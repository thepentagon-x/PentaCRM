import { randomUUID } from 'node:crypto';
import { hashPassword } from '@pentacrm/auth';
import {
  CAMPAIGNS,
  DEAL_STAGES,
  DEMO_CONNECTIONS,
  DEMO_TEAMS,
  DEMO_USERS,
  EMAIL_EXCHANGES,
  LEAD_STAGES,
  NOTE_BODIES,
  ORGANIZATIONS,
  SOURCES,
  TAGS,
  TASK_TITLES,
  demoLeads,
} from '@pentacrm/demo-data';
import { DEFAULT_ROLES, conversionTransactionId, normalizeEmail, normalizePhone } from '@pentacrm/domain';
import { ConversionStatus, type Db, type Prisma, type Tx } from '../src/index';

const HOUR = 3_600_000;

/** What every installation needs: roles, stages and sources. Safe to run again; it keeps admins' changes. */
export async function seedBase(db: Tx): Promise<void> {
  if (!(await db.workspace.findFirst())) await db.workspace.create({ data: { name: 'PentaCRM' } });
  for (const { permissions, ...role } of DEFAULT_ROLES) {
    await db.role.upsert({
      where: { key: role.key },
      // Admins always hold every permission, including ones added by a later version.
      update: role.key === 'admin' ? { permissions } : {},
      create: { ...role, permissions, isSystem: true },
    });
  }
  if ((await db.leadStage.count()) === 0) {
    await db.leadStage.createMany({
      data: LEAD_STAGES.map(({ key, ...s }, position) => ({
        ...s,
        requiredFields: [...s.requiredFields],
        position,
        isDefault: key === 'new',
      })),
    });
  }
  if ((await db.dealStage.count()) === 0) {
    await db.dealStage.createMany({
      data: DEAL_STAGES.map(({ key, ...s }, position) => ({ ...s, position, isDefault: key === 'discovery' })),
    });
  }
  await db.leadSource.createMany({ data: SOURCES.map((s) => ({ ...s })), skipDuplicates: true });
}

/** Creates the first administrator of a real installation. Does nothing when the address already exists. */
export async function createAdmin(db: Tx, email: string, password: string): Promise<boolean> {
  const address = normalizeEmail(email);
  if (!address) throw new Error('ADMIN_EMAIL is not a valid email address');
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must have at least 12 characters');
  if (await db.user.findUnique({ where: { email: address } })) return false;
  const role = await db.role.findUniqueOrThrow({ where: { key: 'admin' } });
  await db.user.create({
    data: {
      email: address,
      name: address.split('@')[0] ?? address,
      passwordHash: await hashPassword(password),
      status: 'ACTIVE',
      roleId: role.id,
    },
  });
  return true;
}

/**
 * Fictional records for a demo workspace. Expects seedBase to have run and no records to exist.
 * Accounts and configuration that are already there are used, not replaced.
 */
export async function seedDemo(db: Db, password: string, now = new Date()): Promise<{ leads: number; deals: number }> {
  const passwordHash = await hashPassword(password);
  const people = demoLeads(now).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  return db.$transaction(
    async (tx) => {
      const [roles, leadStages, dealStages, sources] = await Promise.all([
        tx.role.findMany(),
        tx.leadStage.findMany({ orderBy: { position: 'asc' } }),
        tx.dealStage.findMany({ orderBy: { position: 'asc' } }),
        tx.leadSource.findMany(),
      ]);
      // An admin may have renamed or removed a stage, so the next best one of the same kind will do.
      const pick = <T extends { name: string; category: string; position: number }>(
        rows: T[],
        wanted: readonly { key: string; name: string; category: string }[],
        key: string,
      ): T => {
        const position = wanted.findIndex((s) => s.key === key);
        const want = wanted[position];
        const alike = rows.filter((r) => r.category === want?.category);
        const row =
          rows.find((r) => r.name === want?.name) ?? alike.find((r) => r.position === position) ?? alike[0] ?? rows[0];
        if (!row) throw new Error('Run the base seed first');
        return row;
      };
      const leadStage = (key: string) => pick(leadStages, LEAD_STAGES, key);
      const dealStage = (key: string) => pick(dealStages, DEAL_STAGES, key);

      const users: { id: string; key: string; team: string | null; name: string; email: string; roleKey: string }[] =
        [];
      for (const { key, team, name, email, role } of DEMO_USERS) {
        const access = { passwordHash, status: 'ACTIVE' as const, roleId: roles.find((r) => r.key === role)?.id ?? '' };
        const { id } = await tx.user.upsert({
          where: { email },
          update: access,
          create: { ...access, email, name, isDemo: true, createdAt: new Date(now.getTime() - 120 * 24 * HOUR) },
        });
        // The password was just set again, so nothing issued before it may still work.
        await tx.session.deleteMany({ where: { userId: id } });
        await tx.userToken.deleteMany({ where: { userId: id } });
        users.push({ id, key, team, name, email, roleKey: role });
      }
      // Simulated connections. One that somebody set up is left alone.
      for (const { key, label, perUser } of DEMO_CONNECTIONS)
        for (const user of perUser ? users : [null]) {
          if (await tx.connectorConnection.count({ where: { connectorKey: key, userId: user?.id ?? null } })) continue;
          await tx.connectorConnection.create({
            data: {
              connectorKey: key,
              label,
              userId: user?.id,
              status: 'DEMO',
              accountLabel: user?.email ?? 'Demo account',
            },
          });
        }
      const userId = (key: string | null) => users.find((u) => u.key === key)?.id ?? null;
      for (const name of DEMO_TEAMS) {
        const members = users.filter((u) => u.team === name);
        await tx.team.upsert({
          where: { name },
          update: {},
          create: { name, members: { create: members.map((m, i) => ({ userId: m.id, isLead: i === 0 })) } },
        });
      }

      const campaigns = [];
      for (const { key, utm, ...data } of CAMPAIGNS) {
        const where = { platform_externalId: { platform: data.platform, externalId: data.externalId } };
        campaigns.push({ ...(await tx.campaign.upsert({ where, update: {}, create: data })), key, utm });
      }
      await tx.tag.createMany({ data: TAGS.map((t) => ({ ...t })), skipDuplicates: true });
      const tags = await tx.tag.findMany();
      const organizations = ORGANIZATIONS.map(([name, industry, location, companySize], i) => ({
        id: randomUUID(),
        name,
        industry,
        location,
        companySize,
        website: `https://www.example.com/${name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
        isDemo: true,
        createdAt: new Date(now.getTime() - (100 - i) * 24 * HOUR),
      }));
      await tx.organization.createMany({ data: organizations });
      const field = async (key: string, data: { label: string; type: 'NUMBER' | 'SELECT'; options?: string[] }) =>
        (
          await tx.customFieldDefinition.upsert({
            where: { recordType_key: { recordType: 'LEAD', key } },
            update: {},
            create: { ...data, recordType: 'LEAD', key },
          })
        ).id;
      const siteSize = await field('site_size', { label: 'Site size (sq ft)', type: 'NUMBER' });
      const access = await field('access', {
        label: 'Building access',
        type: 'SELECT',
        options: ['Goods lift', 'Stairs only', 'Ground floor'],
      });

      const rows = {
        contacts: [] as Prisma.ContactCreateManyInput[],
        leads: [] as Prisma.LeadCreateManyInput[],
        touches: [] as Prisma.LeadTouchCreateManyInput[],
        leadTags: [] as Prisma.LeadTagCreateManyInput[],
        history: [] as Prisma.LeadStageHistoryCreateManyInput[],
        assignments: [] as Prisma.LeadAssignmentCreateManyInput[],
        deals: [] as Prisma.DealCreateManyInput[],
        dealHistory: [] as Prisma.DealStageHistoryCreateManyInput[],
        tasks: [] as Prisma.TaskCreateManyInput[],
        notes: [] as Prisma.NoteCreateManyInput[],
        comments: [] as Prisma.CommentCreateManyInput[],
        calls: [] as Prisma.CallLogCreateManyInput[],
        threads: [] as Prisma.EmailThreadCreateManyInput[],
        emails: [] as Prisma.EmailMessageCreateManyInput[],
        messages: [] as Prisma.MessageCreateManyInput[],
        activities: [] as Prisma.ActivityCreateManyInput[],
        customValues: [] as Prisma.CustomFieldValueCreateManyInput[],
        conversions: [] as Prisma.ConversionEventCreateManyInput[],
        conversionLogs: [] as Prisma.ConversionUploadLogCreateManyInput[],
        notifications: [] as Prisma.NotificationCreateManyInput[],
      };

      for (const [i, p] of people.entries()) {
        const id = randomUUID();
        const owner = userId(p.owner);
        const organization = organizations[p.organizationIndex];
        const campaign = campaigns.find((c) => c.key === p.campaign);
        const reached = (key: string) => p.journey.find((j) => j.stage === key)?.at ?? null;
        const contactId = p.deal ? randomUUID() : null;
        const last = p.journey.at(-1)?.at ?? p.createdAt;
        // Two people wrote in twice with a second address, for the duplicate review screen.
        const twin = i === people.length - 1 || i === people.length - 4 ? people[i - 20] : undefined;
        const phone = twin?.phone ?? p.phone;
        const act = (type: string, summary: string, at: Date, actorId = owner, detail?: string) =>
          rows.activities.push({ type, summary, occurredAt: at, actorId, leadId: id, data: detail ? { detail } : {} });

        if (contactId) {
          rows.contacts.push({
            id: contactId,
            fullName: p.fullName,
            email: p.email,
            emailNormalized: p.email,
            phone,
            phoneNormalized: normalizePhone(phone, 'US'),
            jobTitle: p.jobTitle,
            organizationId: organization?.id,
            isDemo: true,
            createdAt: p.createdAt,
          });
        }
        rows.leads.push({
          id,
          fullName: p.fullName,
          email: p.email,
          emailNormalized: p.email,
          phone,
          phoneNormalized: normalizePhone(phone, 'US'),
          company: organization?.name,
          jobTitle: p.jobTitle,
          sourceId: sources.find((s) => s.key === p.source)?.id,
          campaignId: campaign?.id,
          adPlatform: campaign?.platform,
          enquiredAt: p.createdAt,
          ownerId: owner,
          stageId: leadStage(p.stage).id,
          stageChangedAt: last,
          boardRank: (people.length - i) * 1024,
          dealValue: p.value,
          expectedCloseDate: p.expectedCloseDate,
          followUpAt: p.followUpAt,
          description: p.need,
          // Invented people, so their consent is invented too. Real leads only have what was recorded.
          adUserDataConsent: p.gclid ? 'GRANTED' : 'UNSPECIFIED',
          lostReason: p.lostReason,
          contactedAt: reached('contacted'),
          qualifiedAt: reached('qualified'),
          meetingAt: reached('meeting'),
          wonAt: reached('won'),
          lostAt: reached('lost'),
          notQualifiedAt: reached('not_qualified'),
          contactId,
          organizationId: organization?.id,
          isDemo: true,
          createdAt: p.createdAt,
          updatedAt: last,
        });
        if (campaign) {
          const touch = {
            leadId: id,
            gclid: p.gclid,
            utmSource: campaign.platform.replace('_ads', ''),
            utmMedium: 'cpc',
            utmCampaign: campaign.utm,
            landingPageUrl: `https://www.example.com/offices?utm_campaign=${campaign.utm}`,
            campaignId: campaign.id,
            occurredAt: new Date(p.createdAt.getTime() - HOUR),
          };
          rows.touches.push({ ...touch, kind: 'FIRST' }, { ...touch, kind: 'LAST' });
        }
        rows.leadTags.push(...tags.filter((t) => p.tags.includes(t.name)).map((t) => ({ leadId: id, tagId: t.id })));
        if (i % 3 === 0) {
          rows.customValues.push(
            { definitionId: siteSize, leadId: id, value: 1200 + ((i * 370) % 9000) },
            {
              definitionId: access,
              leadId: id,
              value: ['Goods lift', 'Stairs only', 'Ground floor'][i % 9 === 0 ? 0 : 2] ?? '',
            },
          );
        }

        act('lead.created', 'added this lead', p.createdAt, null);
        if (owner) {
          const at = new Date(p.createdAt.getTime() + 60_000);
          rows.assignments.push({ leadId: id, userId: owner, assignedById: userId('manager'), assignedAt: at });
          const name = users.find((u) => u.id === owner)?.name;
          act('lead.assigned', `assigned this lead to ${name}`, at, userId('manager'));
        }
        for (const [step, j] of p.journey.entries()) {
          const from = p.journey[step - 1];
          rows.history.push({
            leadId: id,
            fromStageId: from ? leadStage(from.stage).id : null,
            toStageId: leadStage(j.stage).id,
            changedById: from ? owner : null,
            changedAt: j.at,
          });
          if (from) act('lead.stage_changed', `moved this lead to ${leadStage(j.stage).name}`, j.at);
        }

        if (p.deal) {
          const dealId = randomUUID();
          const at = reached('qualified') ?? p.createdAt;
          const name = `${organization?.name ?? p.fullName}: fit-out`;
          const stage = dealStage(p.deal);
          const closedAt = p.deal === 'won' ? reached('won') : null;
          rows.deals.push({
            id: dealId,
            name,
            organizationId: organization?.id,
            contactId,
            leadId: id,
            ownerId: owner,
            convertedById: owner,
            convertedAt: at,
            value: p.value,
            expectedCloseDate: p.expectedCloseDate,
            stageId: stage.id,
            stageChangedAt: closedAt ?? at,
            boardRank: (people.length - i) * 1024,
            probability: stage.probability,
            description: p.need,
            closedAt,
            isDemo: true,
            createdAt: at,
          });
          const first = dealStage('discovery');
          rows.dealHistory.push({ dealId, toStageId: first.id, changedById: owner, changedAt: at });
          if (stage.id !== first.id) {
            rows.dealHistory.push({
              dealId,
              fromStageId: first.id,
              toStageId: stage.id,
              changedById: owner,
              changedAt: closedAt ?? new Date(at.getTime() + 2 * HOUR),
            });
          }
          act('lead.converted', `created the deal ${name}`, at);
          rows.activities.push({
            type: 'deal.created',
            summary: 'created this deal',
            occurredAt: at,
            actorId: owner,
            dealId,
          });
        }

        const open = p.stage !== 'won' && p.stage !== 'lost' && p.stage !== 'not_qualified';
        if (owner && open && i % 2 === 0) {
          const title = TASK_TITLES[i % TASK_TITLES.length] ?? 'Follow up';
          const done = i % 14 === 0;
          const createdAt = new Date(Math.max(p.createdAt.getTime(), now.getTime() - 3 * 24 * HOUR));
          rows.tasks.push({
            title,
            status: done ? 'DONE' : i % 10 === 0 ? 'IN_PROGRESS' : 'TODO',
            priority: (['HIGH', 'MEDIUM', 'LOW'] as const)[i % 3],
            dueAt: new Date(now.getTime() + ((i % 12) - 3) * 14 * HOUR),
            completedAt: done ? now : null,
            // Reminders for tasks already due would all arrive at once on the first run.
            remindedAt: (i % 12) - 3 <= 0 ? now : null,
            overdueNotifiedAt: (i % 12) - 3 <= 0 ? now : null,
            assigneeId: owner,
            createdById: userId('manager'),
            leadId: id,
            isDemo: true,
            createdAt,
          });
          act('task.created', 'added a task', createdAt, userId('manager'), title);
        }
        if (owner && i % 3 === 1) {
          const body = NOTE_BODIES[i % NOTE_BODIES.length] ?? '';
          const at = new Date(last.getTime() + HOUR / 2);
          rows.notes.push({ body, authorId: owner, leadId: id, createdAt: at });
          act('note.created', 'added a note', at, owner, body);
        }
        if (owner && i % 5 === 2) {
          const body = 'Please keep the delivery team in the loop on this one.';
          rows.comments.push({ body, authorId: userId('manager'), leadId: id, createdAt: last });
          act('comment.created', 'commented', last, userId('manager'), body);
        }
        if (owner && reached('contacted') && i % 2 === 1) {
          const at = reached('contacted') as Date;
          const summary = 'Talked through the scope and next steps.';
          rows.calls.push({
            direction: 'OUTBOUND',
            toNumber: phone,
            durationSec: 90 + ((i * 47) % 600),
            startedAt: at,
            summary,
            userId: owner,
            leadId: id,
            contactId,
          });
          act('call.logged', 'logged a call', at, owner, summary);
        }
        if (owner && i % 4 === 0) {
          const exchange = EMAIL_EXCHANGES[i % EMAIL_EXCHANGES.length] as (typeof EMAIL_EXCHANGES)[number];
          const seller = users.find((u) => u.id === owner);
          const threadId = randomUUID();
          const receivedAt = new Date(Math.min(last.getTime() + 3 * HOUR, now.getTime() - (i + 1) * HOUR));
          const replied = i % 8 === 0;
          const sentAt = new Date(receivedAt.getTime() + HOUR / 2);
          rows.threads.push({
            id: threadId,
            subject: exchange.subject,
            snippet: exchange.inbound.replace(/\s+/g, ' ').slice(0, 120),
            ownerId: owner,
            leadId: id,
            contactId,
            isRead: replied,
            lastMessageAt: replied ? sentAt : receivedAt,
            isDemo: true,
            createdAt: receivedAt,
          });
          rows.emails.push({
            threadId,
            direction: 'INBOUND',
            status: 'RECEIVED',
            fromAddress: p.email,
            fromName: p.fullName,
            to: [seller?.email ?? ''],
            subject: exchange.subject,
            bodyText: exchange.inbound,
            sentAt: receivedAt,
          });
          act('email.received', 'received an email', receivedAt, null, exchange.subject);
          if (replied) {
            rows.emails.push({
              threadId,
              direction: 'OUTBOUND',
              status: 'SENT',
              fromAddress: seller?.email ?? '',
              fromName: seller?.name,
              authorId: owner,
              to: [p.email],
              subject: `Re: ${exchange.subject}`,
              bodyText: exchange.outbound,
              sentAt,
            });
            act('email.sent', 'sent an email', sentAt, owner, exchange.subject);
          }
        }
        if (owner && p.source === 'whatsapp') {
          const chat = [
            ['INBOUND', 'RECEIVED', 'Hi, is Tuesday still fine?'],
            ['OUTBOUND', 'READ', 'Yes, 10:00 works.'],
            ['INBOUND', 'RECEIVED', 'Great, see you then.'],
          ] as const;
          for (const [n, [direction, status, body]] of chat.entries()) {
            const inbound = direction === 'INBOUND';
            rows.messages.push({
              direction,
              status,
              body,
              fromNumber: inbound ? phone : null,
              toNumber: inbound ? null : phone,
              leadId: id,
              contactId,
              sentAt: new Date(p.createdAt.getTime() + n * 600_000),
            });
          }
        }

        if (p.gclid) {
          for (const [milestone, at] of [
            ['QUALIFIED', reached('qualified')],
            ['NOT_QUALIFIED', reached('not_qualified')],
            ['CLOSED_WON', reached('won')],
          ] as const) {
            if (!at) continue;
            const failed = i % 11 === 0;
            const conversionId = randomUUID();
            rows.conversions.push({
              id: conversionId,
              leadId: id,
              milestone,
              transactionId: conversionTransactionId(id, milestone),
              conversionActionId: { QUALIFIED: '900000001', CLOSED_WON: '900000002', NOT_QUALIFIED: '900000003' }[
                milestone
              ],
              occurredAt: at,
              value: { QUALIFIED: null, CLOSED_WON: p.value, NOT_QUALIFIED: 0 }[milestone],
              currency: 'USD',
              status: failed ? ConversionStatus.REQUIRES_ATTENTION : ConversionStatus.SUCCEEDED,
              requestId: `demo-${conversionId.slice(0, 8)}`,
              attemptCount: 1,
              lastAttemptAt: at,
              submittedAt: at,
              processedAt: failed ? null : new Date(at.getTime() + HOUR),
              error: failed ? 'Demo: the click is older than the conversion window.' : null,
              isDemo: true,
              createdAt: at,
            });
            rows.conversionLogs.push({
              conversionId,
              kind: 'upload',
              outcome: 'accepted',
              requestId: `demo-${conversionId.slice(0, 8)}`,
              createdAt: at,
            });
          }
        }
        if (owner && now.getTime() - p.createdAt.getTime() < 14 * 24 * HOUR) {
          rows.notifications.push({
            userId: owner,
            type: 'lead.assigned',
            title: `${p.fullName} was assigned to you`,
            body: organization?.name,
            link: `/leads/${id}`,
            readAt: i % 2 ? null : now,
            createdAt: p.createdAt,
          });
        }
        if (!owner) {
          rows.notifications.push(
            ...['admin', 'manager'].map((key) => ({
              userId: userId(key) ?? '',
              type: 'lead.unassigned',
              title: `${p.fullName} has nobody assigned`,
              body: organization?.name,
              link: `/leads/${id}`,
              createdAt: p.createdAt,
            })),
          );
        }
      }

      await tx.contact.createMany({ data: rows.contacts });
      await tx.lead.createMany({ data: rows.leads });
      await tx.leadTouch.createMany({ data: rows.touches });
      await tx.leadTag.createMany({ data: rows.leadTags });
      await tx.leadStageHistory.createMany({ data: rows.history });
      await tx.leadAssignment.createMany({ data: rows.assignments });
      await tx.deal.createMany({ data: rows.deals });
      await tx.dealStageHistory.createMany({ data: rows.dealHistory });
      await tx.task.createMany({ data: rows.tasks });
      await tx.note.createMany({ data: rows.notes });
      await tx.comment.createMany({ data: rows.comments });
      await tx.callLog.createMany({ data: rows.calls });
      await tx.emailThread.createMany({ data: rows.threads });
      await tx.emailMessage.createMany({ data: rows.emails });
      await tx.message.createMany({ data: rows.messages });
      await tx.activity.createMany({ data: rows.activities });
      await tx.customFieldValue.createMany({ data: rows.customValues });
      await tx.conversionEvent.createMany({ data: rows.conversions });
      await tx.conversionUploadLog.createMany({ data: rows.conversionLogs });
      await tx.notification.createMany({ data: rows.notifications });

      const byPhone = new Map<string, string>();
      for (const lead of rows.leads) {
        const earlier = byPhone.get(lead.phoneNormalized ?? '');
        if (earlier && lead.id) {
          await tx.duplicateMatch.create({ data: { leadId: lead.id, existingLeadId: earlier, reasons: ['phone'] } });
        } else if (lead.phoneNormalized && lead.id) byPhone.set(lead.phoneNormalized, lead.id);
      }

      const manager = userId('manager') ?? '';
      if ((await tx.savedView.count({ where: { ownerId: manager } })) === 0)
        await tx.savedView.createMany({
          data: [
            {
              recordType: 'LEAD',
              name: 'High value',
              ownerId: manager,
              isShared: true,
              isPinned: true,
              config: {
                filter: { match: 'all', conditions: [{ field: 'dealValue', operator: 'greater_than', value: 40000 }] },
                sort: '-dealValue',
              },
            },
            {
              recordType: 'LEAD',
              name: 'Nobody assigned',
              ownerId: manager,
              isShared: true,
              config: { filter: { match: 'all', conditions: [{ field: 'ownerId', operator: 'is_empty' }] } },
            },
          ],
        });
      await tx.leadForm.upsert({
        where: { publicKey: 'demo-website-enquiry' },
        update: {},
        create: {
          publicKey: 'demo-website-enquiry',
          name: 'Website enquiry',
          status: 'PUBLISHED',
          fields: [
            { key: 'fullName', label: 'Full name', type: 'text', required: true },
            { key: 'email', label: 'Email', type: 'email', required: true },
            { key: 'phone', label: 'Phone', type: 'tel', required: false },
            { key: 'description', label: 'How can we help?', type: 'textarea', required: false },
          ],
        },
      });
      if ((await tx.automation.count({ where: { createdById: manager } })) === 0)
        await tx.automation.create({
          data: {
            name: 'Call new leads the same day',
            description: 'Adds a task when a lead arrives without a salesperson',
            trigger: 'lead.created',
            isEnabled: true,
            createdById: manager,
            savedById: manager,
            conditions: { match: 'all', conditions: [{ field: 'ownerId', operator: 'is_empty' }] },
            steps: [
              {
                type: 'assign_lead',
                mode: 'round_robin',
                userIds: users.filter((u) => u.roleKey === 'sales').map((u) => u.id),
              },
              { type: 'create_task', title: 'Call {{lead.fullName}}', priority: 'HIGH', dueInHours: 4 },
            ],
          },
        });
      return { leads: rows.leads.length, deals: rows.deals.length };
    },
    { timeout: 60_000 },
  );
}
