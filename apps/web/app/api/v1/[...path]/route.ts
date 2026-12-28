/**
 * TEMPORARY. Read-only sample answers so the screens can be reviewed before the API exists.
 * Deleted in Phase 4, when /api/v1 is proxied to apps/api. Every answer is checked against its contract.
 */
import * as c from '@pentacrm/contracts';
import * as demo from '@pentacrm/demo-data';
import { DEFAULT_ROLES } from '@pentacrm/domain/permissions';
import { z } from 'zod';

const KINDS = [
  'user',
  'role',
  'team',
  'leadStage',
  'dealStage',
  'source',
  'campaign',
  'tag',
  'org',
  'contact',
  'lead',
  'deal',
  'task',
  'note',
  'thread',
  'email',
  'activity',
  'other',
] as const;
const uid = (kind: (typeof KINDS)[number], n: number) =>
  `00000000-0000-4000-8${String(KINDS.indexOf(kind)).padStart(3, '0')}-${String(n).padStart(12, '0')}`;
const nameEmail = (i: number) =>
  demo.EMAIL_EXCHANGES[i % demo.EMAIL_EXCHANGES.length] as (typeof demo.EMAIL_EXCHANGES)[number];

function build() {
  const now = new Date();
  const iso = (d: Date) => d.toISOString();
  const day = (d: Date) => iso(d).slice(0, 10);
  const users = demo.DEMO_USERS.map((u, i) => ({ id: uid('user', i), name: u.name }));
  const userOf = (key: string | null) =>
    key ? (users[demo.DEMO_USERS.findIndex((u) => u.key === key)] ?? null) : null;
  const leadStages = demo.LEAD_STAGES.map((s, position) => ({
    id: uid('leadStage', position),
    name: s.name,
    color: s.color,
    category: s.category,
    position,
  }));
  const dealStages = demo.DEAL_STAGES.map((s, position) => ({
    id: uid('dealStage', position),
    name: s.name,
    color: s.color,
    category: s.category,
    position,
  }));
  const sources = demo.SOURCES.map((s, i) => ({ id: uid('source', i), name: s.name }));
  const campaigns = demo.CAMPAIGNS.map((s, i) => ({ id: uid('campaign', i), name: s.name }));
  const tags = demo.TAGS.map((t, i) => ({ id: uid('tag', i), ...t }));
  const organizations = demo.ORGANIZATIONS.map(([name], i) => ({ id: uid('org', i), name }));
  const people = demo.demoLeads(now);
  const leads = people.map((l) => {
    const at = iso(l.createdAt);
    return {
      id: uid('lead', l.index),
      number: l.index + 1,
      fullName: l.fullName,
      email: l.email,
      phone: l.phone,
      company: organizations[l.organizationIndex]?.name ?? null,
      source: sources[demo.SOURCES.findIndex((s) => s.key === l.source)] ?? null,
      campaign: campaigns[demo.CAMPAIGNS.findIndex((s) => s.key === l.campaign)] ?? null,
      adPlatform: l.campaign ? (demo.CAMPAIGNS.find((x) => x.key === l.campaign)?.platform ?? null) : null,
      owner: userOf(l.owner),
      stage: leadStages[demo.LEAD_STAGES.findIndex((s) => s.key === l.stage)],
      dealValue: l.value,
      currency: 'USD',
      expectedCloseDate: l.expectedCloseDate && day(l.expectedCloseDate),
      followUpAt: l.followUpAt && iso(l.followUpAt),
      enquiredAt: at,
      tags: tags.filter((t) => l.tags.includes(t.name)),
      openTasks: l.index % 3,
      notesCount: l.index % 2,
      version: 1,
      archivedAt: null,
      createdAt: at,
      updatedAt: at,
      customFields: {},
      jobTitle: l.jobTitle,
      adGroup: null,
      description: l.need,
      lostReason: l.lostReason,
      contact: null,
      organization: organizations[l.organizationIndex] ?? null,
      createdBy: null,
      touches: l.gclid
        ? [
            {
              id: uid('other', l.index),
              kind: 'FIRST',
              gclid: l.gclid,
              gbraid: null,
              wbraid: null,
              utmSource: 'google',
              utmMedium: 'cpc',
              utmCampaign: 'office-fit-out',
              utmTerm: null,
              utmContent: null,
              landingPageUrl: 'https://www.example.com/offices',
              referrerUrl: null,
              occurredAt: at,
            },
          ]
        : [],
      deals: [] as { id: string; name: string }[],
      contactedAt: null,
      qualifiedAt: null,
      meetingAt: null,
      wonAt: null,
      lostAt: null,
      adUserDataConsent: 'UNSPECIFIED',
      adPersonalizationConsent: 'UNSPECIFIED',
      pendingDuplicates: l.index === 0 ? 1 : 0,
    };
  });
  const contacts = people
    .filter((l) => l.deal)
    .map((l) => ({
      id: uid('contact', l.index),
      fullName: l.fullName,
      email: l.email,
      phone: l.phone,
      jobTitle: l.jobTitle,
      organization: organizations[l.organizationIndex] ?? null,
      leadCount: 1,
      dealCount: 1,
      archivedAt: null,
      createdAt: iso(l.createdAt),
      updatedAt: iso(l.createdAt),
    }));
  const deals = people
    .filter((l) => l.deal)
    .map((l, i) => {
      const s = demo.DEAL_STAGES.findIndex((x) => x.key === l.deal);
      return {
        id: uid('deal', l.index),
        number: i + 1,
        name: `${organizations[l.organizationIndex]?.name}: fit-out`,
        organization: organizations[l.organizationIndex] ?? null,
        contact: { id: uid('contact', l.index), name: l.fullName },
        owner: userOf(l.owner),
        leadId: uid('lead', l.index),
        value: l.value,
        currency: 'USD',
        expectedCloseDate: l.expectedCloseDate && day(l.expectedCloseDate),
        stage: dealStages[s],
        probability: demo.DEAL_STAGES[s]?.probability ?? 0,
        openTasks: 1,
        notesCount: 0,
        version: 1,
        archivedAt: null,
        createdAt: iso(l.createdAt),
        updatedAt: iso(l.createdAt),
        lead: { id: uid('lead', l.index), name: l.fullName },
        convertedBy: users[1],
        convertedAt: iso(l.createdAt),
        description: l.need,
        lostReason: null,
        closedAt: null,
        customFields: {},
      };
    });
  for (const d of deals) leads.find((l) => l.id === d.leadId)?.deals.push({ id: d.id, name: d.name });
  const orgList = demo.ORGANIZATIONS.map(([name, industry, location, companySize], i) => ({
    id: uid('org', i),
    name,
    website: 'https://www.example.com',
    industry,
    location,
    companySize,
    contactCount: contacts.filter((x) => x.organization?.id === uid('org', i)).length,
    leadCount: leads.filter((x) => x.organization?.id === uid('org', i)).length,
    dealCount: deals.filter((x) => x.organization?.id === uid('org', i)).length,
    archivedAt: null,
    createdAt: iso(now),
    updatedAt: iso(now),
  }));
  const tasks = leads.slice(0, 24).map((l, i) => {
    const dueAt = new Date(now.getTime() + (i - 6) * 20 * 3_600_000);
    return {
      id: uid('task', i),
      title: demo.TASK_TITLES[i % demo.TASK_TITLES.length],
      description: null,
      status: i % 7 === 6 ? 'DONE' : 'TODO',
      priority: (['HIGH', 'MEDIUM', 'LOW'] as const)[i % 3],
      dueAt: iso(dueAt),
      completedAt: null,
      remindBeforeMin: 60,
      assignee: l.owner,
      createdBy: users[1],
      lead: { id: l.id, name: l.fullName },
      deal: null,
      isOverdue: dueAt < now && i % 7 !== 6,
      createdAt: l.createdAt,
      updatedAt: l.createdAt,
    };
  });
  const threads = leads.slice(0, 9).map((l, i) => {
    const x = nameEmail(i);
    const message = (n: number, direction: string, bodyText: string) => ({
      id: uid('email', i * 2 + n),
      direction,
      status: direction === 'INBOUND' ? 'RECEIVED' : 'SENT',
      fromAddress: direction === 'INBOUND' ? l.email : 'priya@pentacrm.example.com',
      fromName: direction === 'INBOUND' ? l.fullName : 'Priya Nair',
      to: [direction === 'INBOUND' ? 'priya@pentacrm.example.com' : l.email],
      cc: [],
      bcc: [],
      subject: x.subject,
      bodyText,
      bodyHtml:
        n === 0
          ? `<p><b>Formatted</b> version.</p><script>top.hacked=1</script><link rel="preconnect" href="https://track.example"><img src="https://track.example/p.gif" alt="logo">`
          : null,
      sentAt: iso(new Date(now.getTime() - (i * 9 + 3 - n) * 3_600_000)),
      error: null,
      attachments: [],
    });
    const messages = [message(0, 'INBOUND', x.inbound), ...(i % 2 ? [message(1, 'OUTBOUND', x.outbound)] : [])];
    return {
      id: uid('thread', i),
      subject: x.subject,
      snippet: x.inbound.slice(0, 90).replaceAll('\n', ' '),
      participants: [l.email],
      isRead: i > 2,
      messageCount: messages.length,
      hasAttachments: false,
      hasDraft: false,
      lead: { id: l.id, name: l.fullName },
      deal: null,
      contact: null,
      lastMessageAt: messages.at(-1)?.sentAt,
      messages,
    };
  });
  const activities = leads.slice(0, 40).map((l, i) => ({
    id: uid('activity', i),
    type: (['lead.created', 'lead.stage_changed', 'note.created', 'call.logged'] as const)[i % 4],
    summary: ['added this lead', `moved it to ${l.stage?.name}`, 'added a note', 'logged a call'][i % 4],
    data: i % 4 === 2 ? { detail: demo.NOTE_BODIES[i % 4] } : {},
    actor: l.owner,
    record: { type: 'lead', id: l.id, name: l.fullName },
    occurredAt: iso(new Date(now.getTime() - i * 5 * 3_600_000)),
  }));
  return {
    now,
    iso,
    day,
    users,
    leadStages,
    dealStages,
    sources,
    campaigns,
    tags,
    organizations,
    leads,
    contacts,
    deals,
    orgList,
    tasks,
    threads,
    activities,
  };
}
type Data = ReturnType<typeof build>;

const connectors = [
  ['gmail', 'Gmail', 'Read and send email from the CRM.', 'email', 'user', 'NOT_CONFIGURED'],
  ['google_ads', 'Google Ads', 'Receive lead form leads and report conversions.', 'advertising', 'workspace', 'DEMO'],
  [
    'meta_lead_ads',
    'Meta lead ads',
    'Receive leads from Facebook and Instagram forms.',
    'advertising',
    'workspace',
    'CONNECTED',
  ],
  ['whatsapp', 'WhatsApp', 'Message leads from the CRM.', 'messaging', 'workspace', 'ERROR'],
  ['telephony', 'Phone calls', 'Log calls from your phone system.', 'telephony', 'workspace', 'DISCONNECTED'],
] as const;

function answer(path: string, q: URLSearchParams, d: Data): [z.ZodType, unknown] | null {
  const [a, b, sub] = path.split('/');
  const parent = q.get('leadId') ?? q.get('dealId') ?? q.get('contactId') ?? q.get('organizationId');
  const page = <T>(schema: z.ZodType, rows: T[]): [z.ZodType, unknown] => {
    const n = Number(q.get('page') ?? 1),
      size = Number(q.get('pageSize') ?? 25);
    return [
      c.paged(schema),
      { data: rows.slice((n - 1) * size, n * size), page: n, pageSize: size, total: rows.length },
    ];
  };
  const list = (schema: z.ZodType, data: unknown[]): [z.ZodType, unknown] => [c.listOf(schema), { data }];
  const one = <T extends { id: string }>(
    schema: z.ZodType,
    rows: T[],
    extra: (r: T) => object = () => ({}),
  ): [z.ZodType, unknown] | null => {
    const r = rows.find((x) => x.id === b);
    return r ? [schema, { ...r, ...extra(r) }] : null;
  };
  const text = (q.get('search') ?? q.get('q') ?? '').toLowerCase();
  const match = <T>(rows: T[]) => (text ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(text)) : rows);
  const bucket = (key: string, label: string, rows: Data['leads']) => ({
    key,
    label,
    leads: rows.length,
    qualified: rows.filter((l) => l.stage && ['Qualified', 'Site Visit / Meeting', 'Closed Won'].includes(l.stage.name))
      .length,
    won: rows.filter((l) => l.stage?.category === 'WON').length,
    revenue: rows.filter((l) => l.stage?.category === 'WON').reduce((s, l) => s + (l.dealValue ?? 0), 0),
  });
  const board = <T extends { stage?: { id: string } }>(
    stages: { id: string }[],
    rows: T[],
    value: (r: T) => number,
  ) => ({
    columns: stages.map((stage) => {
      const items = rows.filter((r) => r.stage?.id === stage.id);
      return { stage, total: items.length, totalValue: items.reduce((s, r) => s + value(r), 0), items };
    }),
  });

  switch (a) {
    case 'auth': {
      const r = DEFAULT_ROLES[0];
      return b === 'me'
        ? [
            c.me,
            {
              id: d.users[0]?.id,
              name: d.users[0]?.name,
              email: 'admin@pentacrm.example.com',
              role: { id: uid('role', 0), key: r?.key, name: r?.name },
              permissions: r?.permissions,
              workspace: {
                name: 'PentaCRM',
                defaultCurrency: 'USD',
                defaultCountry: 'US',
                timezone: 'UTC',
                demoMode: true,
              },
            },
          ]
        : null;
    }
    case 'lookups':
      return [
        c.lookups,
        {
          users: d.users,
          leadStages: d.leadStages,
          dealStages: d.dealStages,
          sources: d.sources,
          campaigns: d.campaigns,
          tags: d.tags,
          organizations: d.organizations,
          customFields: [],
        },
      ];
    case 'leads':
      return b === 'board'
        ? [c.leadBoard, board(d.leadStages, match(d.leads), (l) => l.dealValue ?? 0)]
        : b
          ? one(c.lead, d.leads)
          : page(c.leadListItem, match(d.leads));
    case 'deals':
      return b === 'board'
        ? [c.dealBoard, board(d.dealStages, match(d.deals), (l) => l.value ?? 0)]
        : b
          ? one(c.deal, d.deals)
          : page(c.dealListItem, match(d.deals));
    case 'contacts':
      return b
        ? one(c.contact, d.contacts, (r) => ({
            customFields: {},
            leads: d.leads.filter((l) => l.email === r.email),
            deals: d.deals.filter((x) => x.contact.id === r.id),
          }))
        : page(c.contactListItem, match(d.contacts));
    case 'organizations':
      return b
        ? one(c.organization, d.orgList, (r) => ({
            address: null,
            description: null,
            customFields: {},
            contacts: d.contacts.filter((x) => x.organization?.id === r.id),
            leads: d.leads.filter((x) => x.organization?.id === r.id),
            deals: d.deals.filter((x) => x.organization?.id === r.id),
          }))
        : page(c.organizationListItem, match(d.orgList));
    case 'tasks':
      return b
        ? one(c.task, d.tasks)
        : page(
            c.task,
            match(d.tasks).filter((t) => (parent ? t.lead.id === parent : q.get('scope') !== 'overdue' || t.isOverdue)),
          );
    case 'views':
      return list(c.savedView, []);
    case 'notes':
      return list(c.note, [
        {
          id: uid('note', 0),
          title: null,
          body: demo.NOTE_BODIES[0],
          isPrivate: false,
          author: d.users[2],
          canEdit: true,
          createdAt: d.iso(d.now),
          updatedAt: d.iso(d.now),
        },
      ]);
    case 'comments':
      return list(c.comment, []);
    case 'calls':
      return list(c.call, [
        {
          id: uid('other', 900),
          direction: 'OUTBOUND',
          status: 'COMPLETED',
          fromNumber: null,
          toNumber: null,
          durationSec: 312,
          startedAt: d.iso(d.now),
          summary: 'Agreed a site visit.',
          recordingUrl: null,
          provider: 'manual',
          user: d.users[2],
        },
      ]);
    case 'attachments':
      return list(c.attachment, []);
    case 'activities':
      return page<unknown>(
        c.activity,
        parent ? d.activities.slice(0, 6).map((x) => ({ ...x, record: null })) : d.activities,
      );
    case 'emails':
      return sub
        ? [c.thread, d.threads.find((t) => t.id === sub)]
        : page(
            c.threadListItem,
            match(d.threads).filter((t) => (!parent || t.lead.id === parent) && q.get('folder') !== 'drafts'),
          );
    case 'messages': {
      const msg = (i: number, direction: string, body: string) => ({
        id: uid('other', 800 + i),
        channel: 'whatsapp',
        direction,
        status: direction === 'INBOUND' ? 'RECEIVED' : 'READ',
        body,
        templateName: null,
        error: null,
        sentAt: d.iso(new Date(d.now.getTime() - (9 - i) * 600_000)),
      });
      const all = [
        msg(0, 'INBOUND', 'Hi, is Tuesday still fine?'),
        msg(1, 'OUTBOUND', 'Yes, 10:00 works.'),
        msg(2, 'INBOUND', 'Great, see you then.'),
      ];
      return b
        ? list(
            c.conversation,
            d.leads.slice(0, 4).map((l, i) => ({
              lead: { id: l.id, name: l.fullName },
              phone: l.phone,
              last: all[2],
              unanswered: i === 0,
            })),
          )
        : list(c.message, all);
    }
    case 'notifications': {
      const rows = d.leads.slice(0, 8).map((l, i) => ({
        id: uid('other', 700 + i),
        type: 'lead.assigned',
        title: `${l.fullName} was assigned to you`,
        body: l.company,
        link: `/leads/${l.id}`,
        readAt: i < 3 ? null : l.createdAt,
        createdAt: l.createdAt,
      }));
      return page(c.notification, q.get('unread') ? rows.filter((r) => !r.readAt) : rows);
    }
    case 'search':
      return list(
        c.searchResult,
        match(d.leads)
          .slice(0, 8)
          .map((l) => ({ type: 'lead', id: l.id, title: l.fullName, subtitle: l.company })),
      );
    case 'dashboard': {
      const count = (n: string) => d.leads.filter((l) => l.stage?.name === n).length;
      const won = bucket('', '', d.leads);
      const open = d.deals.filter((x) => x.stage?.category === 'OPEN');
      return [
        c.dashboard,
        {
          range: { from: d.iso(new Date(d.now.getTime() - 30 * 864e5)), to: d.iso(d.now) },
          currency: 'USD',
          totals: {
            totalLeads: d.leads.length,
            newLeads: 31,
            contacted: 24,
            qualified: won.qualified,
            meetings: count('Site Visit / Meeting'),
            won: won.won,
            lost: count('Closed Lost'),
            openDeals: open.length,
            pipelineValue: open.reduce((s, x) => s + (x.value ?? 0), 0),
            wonRevenue: won.revenue,
            qualifiedRate: won.qualified / d.leads.length,
            wonRate: won.won / d.leads.length,
            needFollowUp: 19,
            overdueFollowUps: 6,
          },
          previous: { newLeads: 26, qualified: 14, won: 13, wonRevenue: 300000 },
          otherCurrencies: [],
          trend: Array.from({ length: 30 }, (_, i) => {
            const on = d.day(new Date(d.now.getTime() - (29 - i) * 864e5));
            return {
              date: on,
              leads: d.leads.filter((l) => l.createdAt.startsWith(on)).length,
              qualified: (i * 7) % 4,
              won: i % 5 === 0 ? 1 : 0,
            };
          }),
          stages: d.leadStages.map((s) => ({ id: s.id, name: s.name, color: s.color, count: count(s.name) })),
          sources: d.sources.map((s) =>
            bucket(
              s.id,
              s.name,
              d.leads.filter((l) => l.source?.id === s.id),
            ),
          ),
          campaigns: d.campaigns.map((s) =>
            bucket(
              s.id,
              s.name,
              d.leads.filter((l) => l.campaign?.id === s.id),
            ),
          ),
          team: d.users.slice(2).map((u) =>
            bucket(
              u.id,
              u.name,
              d.leads.filter((l) => l.owner?.id === u.id),
            ),
          ),
          followUps: d.leads
            .filter((l) => l.followUpAt)
            .slice(0, 8)
            .map((l) => ({
              id: l.id,
              name: l.fullName,
              owner: l.owner?.name ?? null,
              followUpAt: l.followUpAt,
              isOverdue: new Date(l.followUpAt as string) < d.now,
            })),
        },
      ];
    }
    case 'reports':
      return [
        c.report,
        {
          key: b,
          title: c.REPORTS[b as c.ReportKey],
          currency: 'USD',
          columns: [
            { key: 'label', label: 'Name', type: 'text' },
            { key: 'leads', label: 'Leads', type: 'number' },
            { key: 'rate', label: 'Won', type: 'percent' },
            { key: 'revenue', label: 'Revenue', type: 'money' },
          ],
          rows: d.sources
            .map((s) =>
              bucket(
                s.id,
                s.name,
                d.leads.filter((l) => l.source?.id === s.id),
              ),
            )
            .map((r) => ({ label: r.label, leads: r.leads, rate: r.leads ? r.won / r.leads : 0, revenue: r.revenue })),
        },
      ];
    case 'settings':
      return [
        c.workspaceSettings,
        { name: 'PentaCRM', defaultCurrency: 'USD', defaultCountry: 'US', timezone: 'UTC', createLeadFromEmail: false },
      ];
    case 'users':
      return list(
        c.user,
        demo.DEMO_USERS.map((u, i) => ({
          id: d.users[i]?.id,
          name: u.name,
          email: u.email,
          status: 'ACTIVE',
          role: {
            id: uid(
              'role',
              DEFAULT_ROLES.findIndex((r) => r.key === u.role),
            ),
            key: u.role,
            name: DEFAULT_ROLES.find((r) => r.key === u.role)?.name,
          },
          teams: [],
          lastLoginAt: null,
          createdAt: d.iso(d.now),
        })),
      );
    case 'teams':
      return list(
        c.team,
        demo.DEMO_TEAMS.map((name, i) => ({
          id: uid('team', i),
          name,
          members: d.users
            .filter((_, n) => demo.DEMO_USERS[n]?.team === name)
            .map((u, n) => ({ ...u, isLead: n === 0 })),
        })),
      );
    case 'roles':
      return list(
        c.role,
        DEFAULT_ROLES.map((r, i) => ({
          id: uid('role', i),
          ...r,
          isSystem: true,
          userCount: demo.DEMO_USERS.filter((u) => u.role === r.key).length,
        })),
      );
    case 'lead-stages':
      return list(
        c.leadStage,
        d.leadStages.map((s, i) => ({
          ...s,
          isActive: true,
          isDefault: i === 0,
          metricKey: demo.LEAD_STAGES[i]?.metricKey,
          requiredFields: demo.LEAD_STAGES[i]?.requiredFields,
          allowedStageIds: [],
          leadCount: d.leads.filter((l) => l.stage?.id === s.id).length,
        })),
      );
    case 'deal-stages':
      return list(
        c.dealStage,
        d.dealStages.map((s, i) => ({
          ...s,
          isActive: true,
          isDefault: i === 0,
          probability: demo.DEAL_STAGES[i]?.probability,
          dealCount: d.deals.filter((l) => l.stage?.id === s.id).length,
        })),
      );
    case 'custom-fields':
      return list(c.customField, [
        {
          id: uid('other', 1),
          recordType: 'LEAD',
          key: 'site_size',
          label: 'Site size',
          type: 'NUMBER',
          options: [],
          isRequired: false,
          isActive: true,
          position: 0,
        },
      ]);
    case 'sources':
      return list(
        c.source,
        d.sources.map((s, i) => ({ ...s, key: demo.SOURCES[i]?.key, isActive: true })),
      );
    case 'campaigns':
      return page<unknown>(
        c.campaign,
        d.campaigns.map((s, i) => ({
          ...s,
          platform: demo.CAMPAIGNS[i]?.platform,
          externalId: demo.CAMPAIGNS[i]?.externalId,
          budget: demo.CAMPAIGNS[i]?.budget,
          leadCount: d.leads.filter((l) => l.campaign?.id === s.id).length,
        })),
      );
    case 'connectors': {
      if (sub === 'events') return page(c.webhookEvent, []);
      const all = connectors.map(([key, name, description, category, scope, status], i) => ({
        key,
        name,
        version: '1.0.0',
        description,
        category,
        scope,
        capabilities: ['webhooks'],
        auth: key === 'gmail' ? 'oauth2' : 'secret',
        configFields: [
          { key: 'accountId', label: 'Account ID', type: 'text', required: true },
          { key: 'token', label: 'Access token', type: 'secret', required: true },
        ],
        webhookUrl: key === 'gmail' ? null : `https://crm.example.com/api/v1/webhooks/${key}`,
        connection:
          status === 'NOT_CONFIGURED'
            ? null
            : {
                id: uid('other', 50 + i),
                status,
                accountLabel: 'Demo account',
                config: {},
                secretsSet: ['token'],
                authExpiresAt: null,
                lastSyncAt: null,
                lastHealthCheckAt: null,
                lastError:
                  status === 'ERROR' ? 'The access token has expired. Create a new one and save it here.' : null,
              },
      }));
      return b ? [c.connector, all.find((x) => x.key === b)] : list(c.connector, all);
    }
    case 'forms': {
      const form = {
        id: uid('other', 60),
        publicKey: 'demo-form-key',
        name: 'Website enquiry',
        status: 'PUBLISHED',
        fields: [
          { key: 'fullName', label: 'Full name', type: 'text', required: true },
          { key: 'email', label: 'Email', type: 'email', required: true },
          { key: 'description', label: 'How can we help?', type: 'textarea', required: false },
        ],
        submitLabel: 'Send',
        successMessage: 'Thanks. We will be in touch soon.',
        redirectUrl: null,
        allowedOrigins: ['https://www.example.com'],
        defaultOwnerId: null,
        submissionCount: 28,
        updatedAt: d.iso(d.now),
      };
      return b ? one(c.leadForm, [form]) : list(c.leadForm, [form]);
    }
    case 'conversions': {
      const rows = d.leads
        .filter((l) => l.stage?.category === 'WON')
        .map((l, i) => ({
          id: uid('other', 200 + i),
          lead: { id: l.id, name: l.fullName },
          milestone: 'CLOSED_WON',
          transactionId: `${l.id}:won`,
          conversionActionId: '123456789',
          occurredAt: l.createdAt,
          value: l.dealValue,
          currency: 'USD',
          status: c.conversionStatus.options[i % 6],
          requestId: null,
          attemptCount: 1,
          lastAttemptAt: null,
          processedAt: null,
          nextStatusCheckAt: null,
          warnings: [],
          error: i % 6 === 4 ? 'The click ID is not valid.' : null,
          isDemo: true,
          logs: [],
        }))
        .filter((r) => !parent || r.lead.id === parent);
      return b ? one(c.conversion, rows) : page(c.conversion, rows);
    }
    case 'automations': {
      const x = {
        id: uid('other', 70),
        name: 'Share out new leads',
        description: 'Takes turns between the sales team',
        trigger: 'lead.created',
        schedule: null,
        conditions: { match: 'all', conditions: [{ field: 'ownerId', operator: 'is_empty' }] },
        steps: [
          { type: 'assign_lead', mode: 'round_robin', userIds: d.users.slice(2).map((u) => u.id) },
          { type: 'delay', minutes: 1440 },
          {
            type: 'if',
            conditions: {
              match: 'all',
              conditions: [{ field: 'stageId', operator: 'equals', value: d.leadStages[0]?.id }],
            },
            then: [{ type: 'create_task', title: 'Call {{lead.fullName}}', priority: 'HIGH', dueInHours: 4 }],
            else: [],
          },
        ],
        isEnabled: true,
        lastRunAt: d.iso(d.now),
        runCount: 31,
        failureCount: 1,
      };
      return sub ? page(c.execution, []) : b ? one(c.automation, [x]) : list(c.automation, [x]);
    }
    case 'duplicates':
      return page(c.duplicateMatch, [
        {
          id: uid('other', 80),
          lead: d.leads[0],
          existing: d.leads[24],
          reasons: ['phone'],
          status: 'PENDING',
          createdAt: d.iso(d.now),
        },
      ]);
    case 'audit':
      return page(c.auditEntry, [
        {
          id: uid('other', 90),
          actor: d.users[0],
          action: 'role.updated',
          entityType: 'role',
          entityId: null,
          changes: { permissions: 1 },
          createdAt: d.iso(d.now),
        },
      ]);
    default:
      return null;
  }
}

const error = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, requestId: 'fixture' } }, { status });
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const found = answer((await params).path.join('/'), new URL(request.url).searchParams, build());
  if (!found?.[1]) return error(404, 'NOT_FOUND', 'Not found');
  const parsed = found[0].safeParse(found[1]);
  return parsed.success ? Response.json(parsed.data) : error(500, 'FIXTURE', z.prettifyError(parsed.error));
}
const notYet = () => error(501, 'NOT_READY', 'Saving starts working once the API is connected.');
export { notYet as POST, notYet as PUT, notYet as PATCH, notYet as DELETE };
