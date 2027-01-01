import type * as c from '@pentacrm/contracts';
import type { Lead, LeadStage, Prisma, Tx } from '@pentacrm/database';
import {
  DomainError,
  assertStageChange,
  canSeeOwned,
  conflict,
  duplicateReasons,
  enterStage,
  hasAttribution,
  inferPlatform,
  invalid,
  normalizeEmail,
  normalizePhone,
  notFound,
  requirePermission,
  type DuplicateReason,
  type Touch,
} from '@pentacrm/domain';
import type { z } from 'zod';
import {
  difference,
  addActivity,
  addAudit,
  addEvent,
  assertActiveUser,
  changedFields,
  iso,
  isoOrNull,
  notify,
  ownScope,
  ownerForNew,
  pageArgs,
  requireUser,
  settingsOf,
  toDate,
  type Ctx,
} from './context';
import { assertParent } from './access';
import { saveCustomValues } from './custom-fields';
import { leadFilter, like, orderBy } from './filters';
import { leadListInclude, leadOut, personRef, stageOut, visibleActivity } from './mappers';

export type CreateLead = z.output<typeof c.createLeadInput>;
export type UpdateLead = z.output<typeof c.updateLeadInput>;
type ListQuery = z.output<typeof c.leadListQuery>;

// ───────────── Reading ─────────────

export function leadWhere(
  ctx: Ctx,
  q: { search?: string; filter?: c.FilterGroup; archived?: boolean },
): Prisma.LeadWhereInput {
  const s = q.search?.trim();
  const digits = s?.replace(/\D/g, '') ?? '';
  return {
    AND: [
      ownScope(ctx),
      { archivedAt: q.archived ? { not: null } : null },
      leadFilter(q.filter),
      s
        ? {
            OR: [
              { fullName: like(s) },
              { emailNormalized: like(s) },
              { company: like(s) },
              ...(digits.length >= 4 ? [{ phoneNormalized: like(digits) }] : []),
              ...(/^(l-)?\d{1,9}$/i.test(s) ? [{ number: Number(s.replace(/\D/g, '')) }] : []),
            ],
          }
        : {},
    ],
  };
}

export async function listLeads(ctx: Ctx, q: ListQuery): Promise<c.Paged<c.LeadListItem>> {
  const where = leadWhere(ctx, q);
  const [rows, total] = await Promise.all([
    ctx.db.lead.findMany({ where, include: leadListInclude(ctx), orderBy: orderBy(q.sort), ...pageArgs(q) }),
    ctx.db.lead.count({ where }),
  ]);
  return { data: rows.map(leadOut), page: q.page, pageSize: q.pageSize, total };
}

export async function leadBoard(ctx: Ctx, q: z.output<typeof c.boardQuery>): Promise<c.LeadBoard> {
  const where = leadWhere(ctx, q);
  const [stages, totals] = await Promise.all([
    ctx.db.leadStage.findMany({ where: { isActive: true }, orderBy: { position: 'asc' } }),
    ctx.db.lead.groupBy({ by: ['stageId'], where, _count: true, _sum: { dealValue: true } }),
  ]);
  const columns = await Promise.all(
    stages.map(async (stage) => {
      const total = totals.find((t) => t.stageId === stage.id);
      const items = await ctx.db.lead.findMany({
        where: { AND: [where, { stageId: stage.id }] },
        include: leadListInclude(ctx),
        orderBy: [{ boardRank: 'asc' }, { id: 'desc' }],
        take: q.perStage,
      });
      return {
        stage: stageOut(stage),
        total: total?._count ?? 0,
        // ponytail: adds amounts whatever their currency; the dashboard is the exact, per-currency view.
        totalValue: total?._sum.dealValue?.toNumber() ?? 0,
        items: items.map(leadOut),
      };
    }),
  );
  return { columns };
}

/**
 * `justSaved` returns a record the actor has just changed: giving it to someone else can end their own
 * access, and that must not look like a failed save. It opens this one record only, never its relations.
 */
export async function getLead(ctx: Ctx, id: string, options: { justSaved?: boolean } = {}): Promise<c.Lead> {
  const l = await ctx.db.lead.findFirst({
    where: { id, ...(options.justSaved ? {} : ownScope(ctx)) },
    include: {
      ...leadListInclude(ctx),
      contact: { select: { id: true, fullName: true } },
      organization: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true } },
      touches: { orderBy: { occurredAt: 'desc' } },
      deals: { where: ownScope(ctx), select: { id: true, name: true } },
      // Not `updatedAt`: reminders, AI labels and board sorting move that with nobody behind them.
      activities: {
        where: { actorId: { not: null }, ...visibleActivity(ctx) },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { occurredAt: true, data: true, actor: { select: { id: true, name: true } } },
      },
    },
  });
  if (!l) throw notFound('Lead');
  const [last] = l.activities;
  const via = (last?.data as { via?: unknown } | undefined)?.via;
  const pendingDuplicates = await ctx.db.duplicateMatch.count({
    where: {
      status: 'PENDING',
      OR: [{ leadId: id }, { existingLeadId: id }],
      // Say so only when the person can open the review.
      lead: ownScope(ctx),
      existingLead: ownScope(ctx),
    },
  });
  return {
    ...leadOut(l),
    jobTitle: l.jobTitle,
    adGroup: l.adGroup,
    description: l.description,
    lostReason: l.lostReason,
    contact: personRef(l.contact),
    organization: l.organization,
    createdBy: l.createdBy,
    lastChange: last?.actor
      ? { by: last.actor, at: iso(last.occurredAt), via: typeof via === 'string' ? via : null }
      : null,
    touches: l.touches.map((t) => ({ ...t, occurredAt: iso(t.occurredAt) })),
    deals: l.deals,
    contactedAt: isoOrNull(l.contactedAt),
    qualifiedAt: isoOrNull(l.qualifiedAt),
    meetingAt: isoOrNull(l.meetingAt),
    wonAt: isoOrNull(l.wonAt),
    lostAt: isoOrNull(l.lostAt),
    adUserDataConsent: l.adUserDataConsent,
    adPersonalizationConsent: l.adPersonalizationConsent,
    pendingDuplicates,
  };
}

// ───────────── Duplicates ─────────────

interface Match {
  lead: Lead & { stage: LeadStage; owner: { name: string } | null };
  reasons: DuplicateReason[];
}

export async function findDuplicates(
  tx: Tx,
  identity: { emailNormalized: string | null; phoneNormalized: string | null },
  excludeId?: string,
): Promise<Match[]> {
  const or = [
    ...(identity.emailNormalized ? [{ emailNormalized: identity.emailNormalized }] : []),
    ...(identity.phoneNormalized ? [{ phoneNormalized: identity.phoneNormalized }] : []),
  ];
  if (or.length === 0) return [];
  const leads = await tx.lead.findMany({
    where: { OR: or, archivedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}) },
    include: { stage: true, owner: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  return leads.map((lead) => ({ lead, reasons: duplicateReasons(identity, lead) }));
}

/** Records of other people show only who to ask, not what the record says. */
const candidateOut = (ctx: Ctx, { lead, reasons }: Match): c.DuplicateCandidate => {
  const visible = canSeeOwned(ctx.actor, lead.ownerId);
  return {
    id: visible ? lead.id : null,
    fullName: visible ? lead.fullName : 'A lead you cannot open',
    company: visible ? lead.company : null,
    stageName: visible ? lead.stage.name : null,
    ownerName: lead.owner?.name ?? null,
    reasons,
    createdAt: iso(lead.createdAt),
  };
};

/** Two copies of one person arriving together wait for each other, so the second sees the first. */
export async function lockIdentity(tx: Tx, keys: (string | null)[]): Promise<void> {
  for (const key of keys.filter((k): k is string => !!k).sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`lead:${key}`}, 0))`;
  }
}

// ───────────── Writing ─────────────

async function lockLead(tx: Tx, ctx: Ctx, id: string, version?: number): Promise<Lead & { stage: LeadStage }> {
  await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${id}::uuid FOR UPDATE`;
  const lead = await tx.lead.findFirst({ where: { id, ...ownScope(ctx) }, include: { stage: true } });
  if (!lead) throw notFound('Lead');
  if (version !== undefined && version !== lead.version) {
    throw conflict('Someone else changed this lead. Reload it and try again.');
  }
  return lead;
}

async function syncTags(tx: Tx, leadId: string, names: string[], keepOthers = false): Promise<void> {
  const wanted = [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];
  await tx.tag.createMany({ data: wanted.map((name) => ({ name })), skipDuplicates: true });
  const tags = await tx.tag.findMany({ where: { name: { in: wanted } }, select: { id: true } });
  if (!keepOthers) await tx.leadTag.deleteMany({ where: { leadId, tagId: { notIn: tags.map((t) => t.id) } } });
  await tx.leadTag.createMany({ data: tags.map((t) => ({ leadId, tagId: t.id })), skipDuplicates: true });
}

/** Rejects IDs that do not exist with a message for the form, instead of a database error. */
async function assertLinks(tx: Tx, ctx: Ctx, input: Partial<UpdateLead>): Promise<void> {
  if (input.sourceId && !(await tx.leadSource.count({ where: { id: input.sourceId } })))
    throw invalid('That source no longer exists', { fields: { sourceId: 'Choose a source' } });
  if (input.campaignId && !(await tx.campaign.count({ where: { id: input.campaignId } })))
    throw invalid('That campaign no longer exists', { fields: { campaignId: 'Choose a campaign' } });
  await assertParent(tx, ctx, { contactId: input.contactId, organizationId: input.organizationId }, { optional: true });
}

const EMAIL_ERROR = { fields: { email: 'Enter a valid email address' } };

export interface CreateLeadOptions {
  /** Forms and webhooks cannot ask a person, so they save the lead and flag it for review. */
  onDuplicate?: 'refuse' | 'flag';
  firstTouch?: Touch;
  lastTouch?: Touch;
  /** Extra attribution for touches, such as Google's own lead ID. */
  activity?: string;
  isDemo?: boolean;
}

/** The only way a lead is created, whatever its source. Runs in the caller's transaction. */
export async function createLeadIn(
  tx: Tx,
  ctx: Ctx,
  input: CreateLead,
  options: CreateLeadOptions = {},
): Promise<{ id: string; duplicateOf: string[] }> {
  requirePermission(ctx.actor, 'records.write');
  const settings = await settingsOf(tx);
  const emailNormalized = normalizeEmail(input.email);
  if (input.email && !emailNormalized) throw invalid('Check the email address', EMAIL_ERROR);
  const phoneNormalized = normalizePhone(input.phone, settings.defaultCountry);
  await lockIdentity(tx, [emailNormalized, phoneNormalized]);

  const matches = await findDuplicates(tx, { emailNormalized, phoneNormalized });
  if (matches.length > 0 && !input.allowDuplicate && options.onDuplicate !== 'flag') {
    throw new DomainError('DUPLICATE', 'A lead with this email or phone already exists', {
      candidates: matches.map((m) => candidateOut(ctx, m)),
    });
  }

  await assertLinks(tx, ctx, input);
  const ownerId = ownerForNew(ctx, input.ownerId);
  const owner = ownerId ? await assertActiveUser(tx, ownerId) : null;
  const stages = await tx.leadStage.findMany({ where: { isActive: true } });
  const initial = stages.find((s) => s.isDefault) ?? stages.sort((a, b) => a.position - b.position)[0];
  if (!initial) throw conflict('Add a lead stage first');
  const stage = input.stageId ? stages.find((s) => s.id === input.stageId) : initial;
  if (!stage) throw invalid('Choose a stage', { fields: { stageId: 'Choose a stage' } });
  if (stage.id !== initial.id) assertStageChange({ ...input, ownerId }, initial, stage, []);

  const touch: Touch | undefined = input.attribution && {
    ...input.attribution,
    occurredAt: toDate(input.attribution.occurredAt),
  };
  const first = [options.firstTouch, touch].find(hasAttribution);
  const last = [options.lastTouch, touch, first].find(hasAttribution);
  const now = new Date();
  const entered = enterStage(
    stage,
    { contactedAt: null, qualifiedAt: null, notQualifiedAt: null, meetingAt: null, wonAt: null, lostAt: null },
    now,
  );
  const top = await tx.lead.aggregate({ where: { stageId: stage.id }, _min: { boardRank: true } });

  const lead = await tx.lead.create({
    data: {
      fullName: input.fullName,
      email: input.email,
      emailNormalized,
      phone: input.phone,
      phoneNormalized,
      company: input.company,
      jobTitle: input.jobTitle,
      sourceId: input.sourceId,
      campaignId: input.campaignId,
      adPlatform: input.adPlatform ?? inferPlatform(last ?? first),
      adGroup: input.adGroup,
      enquiredAt: toDate(input.enquiredAt) ?? now,
      ownerId,
      createdById: ctx.actor.userId,
      stageId: stage.id,
      boardRank: (top._min.boardRank ?? 0) - 1024,
      dealValue: input.dealValue,
      currency: input.currency ?? settings.defaultCurrency,
      expectedCloseDate: toDate(input.expectedCloseDate),
      followUpAt: toDate(input.followUpAt),
      description: input.description,
      lostReason: input.lostReason,
      organizationId: input.organizationId,
      contactId: input.contactId,
      adUserDataConsent: input.adUserDataConsent,
      adPersonalizationConsent: input.adPersonalizationConsent,
      isDemo: options.isDemo ?? false,
      ...entered.dates,
    },
  });
  const touches = [
    ...(first ? [{ ...first, kind: 'FIRST' as const }] : []),
    ...(last ? [{ ...last, kind: 'LAST' as const }] : []),
  ];
  if (touches.length > 0) {
    await tx.leadTouch.createMany({
      data: touches.map((t) => ({
        ...t,
        leadId: lead.id,
        campaignId: input.campaignId,
        occurredAt: t.occurredAt ?? now,
      })),
    });
  }
  if (input.tags?.length) await syncTags(tx, lead.id, input.tags);
  // A form or an ad platform cannot be made to fill in the CRM's own required fields.
  await saveCustomValues(tx, 'LEAD', { leadId: lead.id }, input.customFields, ctx.actor.userId !== null);

  await tx.leadStageHistory.create({ data: { leadId: lead.id, toStageId: stage.id, changedById: ctx.actor.userId } });
  await addActivity(tx, ctx, {
    type: 'lead.created',
    summary: options.activity ?? 'added this lead',
    leadId: lead.id,
  });
  if (owner) {
    await recordAssignment(tx, ctx, lead, owner);
  }
  if (matches.length > 0) {
    await tx.duplicateMatch.createMany({
      data: matches.map((m) => {
        // Someone who saw both records and continued has already decided.
        const decided = input.allowDuplicate && ctx.actor.userId !== null && canSeeOwned(ctx.actor, m.lead.ownerId);
        return {
          leadId: lead.id,
          existingLeadId: m.lead.id,
          reasons: m.reasons,
          status: decided ? ('KEPT_SEPARATE' as const) : ('PENDING' as const),
          reviewedById: decided ? ctx.actor.userId : null,
          reviewedAt: decided ? now : null,
        };
      }),
    });
  }
  await addAudit(tx, ctx, 'lead.created', lead.id);
  await addEvent(tx, ctx, 'lead.created', 'lead', lead.id);
  await emitMilestones(tx, ctx, lead.id, stage, entered.milestones);
  return { id: lead.id, duplicateOf: matches.map((m) => m.lead.id) };
}

export async function createLead(ctx: Ctx, input: CreateLead): Promise<c.Lead> {
  const { id } = await ctx.db.$transaction((tx) => createLeadIn(tx, ctx, input));
  return getLead(ctx, id);
}

async function emitMilestones(tx: Tx, ctx: Ctx, leadId: string, stage: LeadStage, milestones: string[]) {
  if (milestones.includes('QUALIFIED')) await addEvent(tx, ctx, 'lead.qualified', 'lead', leadId);
  if (milestones.includes('NOT_QUALIFIED')) await addEvent(tx, ctx, 'lead.not_qualified', 'lead', leadId);
  if (milestones.includes('CLOSED_WON')) await addEvent(tx, ctx, 'lead.won', 'lead', leadId);
  if (stage.category === 'WON' || stage.category === 'LOST')
    await addEvent(tx, ctx, 'lead.closed', 'lead', leadId, { outcome: stage.category });
}

async function recordAssignment(
  tx: Tx,
  ctx: Ctx,
  lead: { id: string; fullName: string; company: string | null },
  owner: { id: string; name: string } | null,
) {
  await tx.leadAssignment.create({ data: { leadId: lead.id, userId: owner?.id, assignedById: ctx.actor.userId } });
  await addActivity(tx, ctx, {
    type: 'lead.assigned',
    summary: owner ? `assigned this lead to ${owner.name}` : 'removed the assigned person',
    leadId: lead.id,
  });
  await addEvent(tx, ctx, 'lead.assigned', 'lead', lead.id, { ownerId: owner?.id ?? null });
  if (owner)
    await notify(tx, ctx, [owner.id], {
      type: 'lead.assigned',
      title: `${lead.fullName} was assigned to you`,
      body: lead.company,
      link: `/leads/${lead.id}`,
    });
}

export async function assignLeadIn(tx: Tx, ctx: Ctx, id: string, ownerId: string | null): Promise<void> {
  requirePermission(ctx.actor, 'records.assign');
  const lead = await lockLead(tx, ctx, id);
  if (lead.ownerId === ownerId) return;
  const owner = ownerId ? await assertActiveUser(tx, ownerId) : null;
  await tx.lead.update({ where: { id }, data: { ownerId, version: { increment: 1 } } });
  await recordAssignment(tx, ctx, lead, owner);
  await addAudit(tx, ctx, 'lead.assigned', id, { from: lead.ownerId, to: ownerId });
}

export async function updateLeadIn(tx: Tx, ctx: Ctx, id: string, input: UpdateLead): Promise<void> {
  requirePermission(ctx.actor, 'records.write');
  const { version, ownerId, tags, customFields, email, phone, ...fields } = input;
  const lead = await lockLead(tx, ctx, id, version);
  await assertLinks(tx, ctx, input);
  const data: Prisma.LeadUncheckedUpdateInput = {
    ...fields,
    enquiredAt: toDate(fields.enquiredAt) ?? undefined,
    expectedCloseDate: toDate(fields.expectedCloseDate),
    followUpAt: toDate(fields.followUpAt),
  };
  if (email !== undefined) {
    data.email = email;
    data.emailNormalized = normalizeEmail(email);
    if (email && !data.emailNormalized) throw invalid('Check the email address', EMAIL_ERROR);
  }
  if (phone !== undefined) {
    data.phone = phone;
    data.phoneNormalized = normalizePhone(phone, (await settingsOf(tx)).defaultCountry);
  }
  // A new date deserves a new reminder.
  if (fields.followUpAt !== undefined && data.followUpAt?.valueOf() !== lead.followUpAt?.valueOf())
    data.followUpRemindedAt = null;
  const saved = await tx.lead.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  if (tags) await syncTags(tx, id, tags);
  await saveCustomValues(tx, 'LEAD', { leadId: id }, customFields, false);

  const changed = changedFields({ email, phone, tags, customFields, ...fields }).filter((key) => {
    const [before, after] = [lead[key as keyof Lead], data[key as keyof typeof data]];
    return (
      key === 'tags' || key === 'customFields' || String(before?.valueOf() ?? '') !== String(after?.valueOf() ?? '')
    );
  });
  if (changed.length > 0) {
    await addActivity(tx, ctx, { type: 'lead.updated', summary: 'updated the details', leadId: id });
    const logged = difference(lead, saved, { email, phone, tags, customFields, ...fields });
    if (logged) await addAudit(tx, ctx, 'lead.updated', id, logged);
    await addEvent(tx, ctx, 'lead.updated', 'lead', id, { fields: changed });
  }
  if (ownerId !== undefined && ownerId !== lead.ownerId) await assignLeadIn(tx, ctx, id, ownerId);
}

export async function updateLead(ctx: Ctx, id: string, input: UpdateLead): Promise<c.Lead> {
  await ctx.db.$transaction((tx) => updateLeadIn(tx, ctx, id, input));
  return getLead(ctx, id, { justSaved: true });
}

/** A rank between two neighbours in the column, or at its top. Neighbours that moved away are ignored. */
export async function rankBetween(
  tx: Tx,
  table: 'lead' | 'deal',
  stageId: string,
  above: string | null | undefined,
  below: string | null | undefined,
): Promise<number> {
  const model = tx[table] as typeof tx.lead;
  const find = (id: string | null | undefined) =>
    id ? model.findFirst({ where: { id, stageId }, select: { boardRank: true } }) : null;
  const read = async () => [(await find(above))?.boardRank, (await find(below))?.boardRank];
  let [a, b] = await read();
  if (a !== undefined && b !== undefined && Math.abs(b - a) < 1e-3) {
    // Repeated drops into one gap run out of decimals, so spread the column out again.
    const rows = await model.findMany({
      where: { stageId },
      orderBy: [{ boardRank: 'asc' }, { id: 'desc' }],
      select: { id: true },
    });
    for (const [i, row] of rows.entries())
      await model.update({ where: { id: row.id }, data: { boardRank: (i + 1) * 1024 } });
    [a, b] = await read();
  }
  if (a !== undefined && b !== undefined) return (a + b) / 2;
  if (a !== undefined) return a + 1024;
  if (b !== undefined) return b - 1024;
  const top = await model.aggregate({ where: { stageId }, _min: { boardRank: true } });
  return (top._min.boardRank ?? 0) - 1024;
}

export async function moveLeadIn(tx: Tx, ctx: Ctx, id: string, input: z.output<typeof c.moveInput>): Promise<void> {
  requirePermission(ctx.actor, 'records.write');
  const lead = await lockLead(tx, ctx, id, input.version);
  if (lead.archivedAt) throw conflict('Restore this lead before moving it');
  const boardRank = await rankBetween(tx, 'lead', input.stageId, input.beforeId, input.afterId);
  if (lead.stageId === input.stageId) {
    await tx.lead.update({ where: { id }, data: { boardRank } });
    return;
  }
  const to = await tx.leadStage.findUnique({ where: { id: input.stageId } });
  if (!to) throw notFound('Stage');
  const allowed = await tx.leadStageTransition.findMany({ where: { fromStageId: lead.stageId } });
  const lostReason = input.lostReason ?? lead.lostReason;
  assertStageChange(
    { ...lead, lostReason },
    lead.stage,
    to,
    allowed.map((t) => t.toStageId),
  );
  const now = new Date();
  const { dates, milestones } = enterStage(to, lead, now);
  await tx.lead.update({
    where: { id },
    data: {
      ...dates,
      stageId: to.id,
      stageChangedAt: now,
      boardRank,
      lostReason: to.category === 'LOST' ? lostReason : lead.lostReason,
      version: { increment: 1 },
    },
  });
  await tx.leadStageHistory.create({
    data: { leadId: id, fromStageId: lead.stageId, toStageId: to.id, changedById: ctx.actor.userId, changedAt: now },
  });
  await addActivity(tx, ctx, {
    type: 'lead.stage_changed',
    summary: `moved this lead from ${lead.stage.name} to ${to.name}`,
    detail: to.category === 'LOST' ? lostReason : null,
    leadId: id,
  });
  await addAudit(tx, ctx, 'lead.stage_changed', id, { from: lead.stage.name, to: to.name });
  await addEvent(tx, ctx, 'lead.stage_changed', 'lead', id, { from: lead.stageId, to: to.id });
  await emitMilestones(tx, ctx, id, to, milestones);
}

export async function moveLead(ctx: Ctx, id: string, input: z.output<typeof c.moveInput>): Promise<c.Lead> {
  await ctx.db.$transaction((tx) => moveLeadIn(tx, ctx, id, input));
  return getLead(ctx, id);
}

async function setArchivedIn(tx: Tx, ctx: Ctx, id: string, archived: boolean): Promise<void> {
  requirePermission(ctx.actor, 'records.archive');
  const lead = await lockLead(tx, ctx, id);
  if (!!lead.archivedAt === archived) return;
  await tx.lead.update({
    where: { id },
    data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } },
  });
  const word = archived ? 'archived' : 'restored';
  await addActivity(tx, ctx, { type: `lead.${word}`, summary: `${word} this lead`, leadId: id });
  await addAudit(tx, ctx, `lead.${word}`, id);
}
export const archiveLead = (ctx: Ctx, id: string, archived: boolean) =>
  ctx.db.$transaction((tx) => setArchivedIn(tx, ctx, id, archived));

export async function deleteLead(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.delete');
  const files = await ctx.db.$transaction(async (tx) => {
    await lockLead(tx, ctx, id);
    const attachments = await tx.attachment.findMany({ where: { leadId: id }, select: { storageKey: true } });
    await tx.lead.delete({ where: { id } });
    await addAudit(tx, ctx, 'lead.deleted', id);
    return attachments.map((a) => a.storageKey);
  });
  await ctx.files.remove(files);
}

/** Each lead is its own transaction, so one refusal does not undo the rest. */
export async function bulkLeads(ctx: Ctx, input: z.output<typeof c.bulkLeadInput>) {
  requireUser(ctx);
  requirePermission(ctx.actor, 'records.write');
  if (input.action === 'assign') requirePermission(ctx.actor, 'records.assign');
  if (input.action === 'archive' || input.action === 'restore') requirePermission(ctx.actor, 'records.archive');
  const failed: { id: string; message: string }[] = [];
  let updated = 0;
  for (const id of new Set(input.ids)) {
    try {
      await ctx.db.$transaction(async (tx) => {
        switch (input.action) {
          case 'assign':
            return assignLeadIn(tx, ctx, id, input.ownerId);
          case 'move':
            return moveLeadIn(tx, ctx, id, { stageId: input.stageId });
          case 'archive':
          case 'restore':
            return setArchivedIn(tx, ctx, id, input.action === 'archive');
          case 'update': {
            const { addTags, ...changes } = input.changes;
            await updateLeadIn(tx, ctx, id, changes);
            if (addTags?.length) {
              await syncTags(tx, id, addTags, true);
              await addActivity(tx, ctx, { type: 'lead.updated', summary: 'added tags', leadId: id });
            }
          }
        }
      });
      updated++;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      failed.push({ id, message: error.message });
    }
  }
  return { updated, failed };
}

// ───────────── Duplicate review ─────────────

export async function listDuplicates(
  ctx: Ctx,
  q: { page: number; pageSize: number },
): Promise<c.Paged<c.DuplicateMatch>> {
  const where: Prisma.DuplicateMatchWhereInput = {
    status: 'PENDING',
    lead: { ...ownScope(ctx), archivedAt: null },
    existingLead: { ...ownScope(ctx), archivedAt: null },
  };
  const include = leadListInclude(ctx);
  const [rows, total] = await Promise.all([
    ctx.db.duplicateMatch.findMany({
      where,
      include: { lead: { include }, existingLead: { include } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.duplicateMatch.count({ where }),
  ]);
  return {
    data: rows.map((d) => ({
      id: d.id,
      lead: leadOut(d.lead),
      existing: leadOut(d.existingLead),
      reasons: d.reasons as DuplicateReason[],
      status: d.status,
      createdAt: iso(d.createdAt),
    })),
    page: q.page,
    pageSize: q.pageSize,
    total,
  };
}

/**
 * A person's decision about two similar leads. "update_existing" fills blanks on the older lead,
 * keeps the newer enquiry's attribution as history and archives the newer lead. Nothing is deleted.
 */
export async function resolveDuplicate(ctx: Ctx, id: string, action: 'keep_separate' | 'update_existing') {
  requirePermission(ctx.actor, 'records.write');
  if (action === 'update_existing') requirePermission(ctx.actor, 'records.archive');
  await ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "DuplicateMatch" WHERE id = ${id}::uuid FOR UPDATE`;
    const match = await tx.duplicateMatch.findFirst({
      where: { id, lead: ownScope(ctx), existingLead: ownScope(ctx) },
    });
    if (!match) throw notFound('Duplicate');
    if (match.status !== 'PENDING') throw conflict('Someone has already reviewed this');
    if (action === 'update_existing') {
      // Locked in ID order, so two reviews of the same pair cannot block each other.
      for (const leadId of [match.leadId, match.existingLeadId].sort()) await lockLead(tx, ctx, leadId);
      const newer = await tx.lead.findUniqueOrThrow({ where: { id: match.leadId }, include: { touches: true } });
      const existing = await tx.lead.findUniqueOrThrow({ where: { id: match.existingLeadId } });
      const FILL = [
        'email',
        'emailNormalized',
        'phone',
        'phoneNormalized',
        'company',
        'jobTitle',
        'dealValue',
        'followUpAt',
        'expectedCloseDate',
        'description',
        'organizationId',
        'contactId',
      ] as const;
      const fill = Object.fromEntries(
        FILL.filter((k) => existing[k] === null && newer[k] !== null).map((k) => [k, newer[k]]),
      );
      await tx.lead.update({ where: { id: existing.id }, data: { ...fill, version: { increment: 1 } } });
      const newest = newer.touches.find((t) => t.kind === 'LAST');
      const copy = ({ id: _id, createdAt: _createdAt, ...t }: (typeof newer.touches)[number]) => ({
        ...t,
        leadId: existing.id,
      });
      if (newest) {
        // The earlier last touch becomes history; the first touch is never replaced.
        await tx.leadTouch.updateMany({ where: { leadId: existing.id, kind: 'LAST' }, data: { kind: 'REPEAT' } });
        await tx.leadTouch.create({ data: copy(newest) });
        if (!(await tx.leadTouch.count({ where: { leadId: existing.id, kind: 'FIRST' } })))
          await tx.leadTouch.create({ data: { ...copy(newest), kind: 'FIRST' } });
      }
      await tx.lead.update({
        where: { id: newer.id },
        data: { archivedAt: newer.archivedAt ?? new Date(), version: { increment: 1 } },
      });
      const label = `L-${String(newer.number).padStart(4, '0')}`;
      await addActivity(tx, ctx, {
        type: 'lead.repeat_enquiry',
        summary: `added a repeat enquiry from ${label}`,
        detail: newer.description,
        leadId: existing.id,
      });
      await addActivity(tx, ctx, {
        type: 'lead.archived',
        summary: `archived this lead as a repeat of L-${String(existing.number).padStart(4, '0')}`,
        leadId: newer.id,
      });
    }
    await tx.duplicateMatch.update({
      where: { id },
      data: {
        status: action === 'keep_separate' ? 'KEPT_SEPARATE' : 'UPDATED_EXISTING',
        reviewedById: ctx.actor.userId,
        reviewedAt: new Date(),
      },
    });
    await addAudit(tx, ctx, 'duplicate.resolved', id, { action, leadId: match.leadId, existing: match.existingLeadId });
  });
}
