/** Settings, menus, search, saved views, notifications and the audit log. */
import * as contracts from '@pentacrm/contracts';
import type * as c from '@pentacrm/contracts';
import { Prisma, type CustomFieldDefinition } from '@pentacrm/database';
import { can, conflict, forbidden, invalid, notFound, requirePermission } from '@pentacrm/domain';
import { STAGE_REQUIRABLE_FIELDS } from '@pentacrm/domain/stages';
import type { z } from 'zod';
import { contactScope } from './access';
import { cached, changeReference } from './cache';
import {
  addAudit,
  changedFields,
  iso,
  isoOrNull,
  ownScope,
  pageArgs,
  requireUser,
  settingsOf,
  type Ctx,
} from './context';
import { like } from './filters';
import { stageOut } from './mappers';
import { taskScope } from './tasks';

// ───────────── Menus and search ─────────────

const fieldOut = (f: CustomFieldDefinition): c.CustomField => ({
  id: f.id,
  recordType: f.recordType,
  key: f.key,
  label: f.label,
  type: f.type,
  options: f.options,
  isRequired: f.isRequired,
  isActive: f.isActive,
  position: f.position,
});

export async function getLookups(ctx: Ctx): Promise<c.Lookups> {
  requireUser(ctx);
  const named = { select: { id: true, name: true }, orderBy: { name: 'asc' } } as const;
  const [reference, campaigns, tags, organizations] = await Promise.all([
    cached(ctx, 'reference', 'menus', 60, menus, () => loadMenus(ctx)),
    // These grow with every lead, so they are always read.
    ctx.db.campaign.findMany({ ...named, take: 500 }),
    ctx.db.tag.findMany({ orderBy: { name: 'asc' }, take: 500 }),
    // ponytail: the first 500 names. Give the picker a server search when a workspace outgrows that.
    ctx.db.organization.findMany({ where: { archivedAt: null }, ...named, take: 500 }),
  ]);
  return { ...reference, campaigns, tags: tags.map((t) => ({ ...t, color: t.color as c.Color })), organizations };
}

const menus = contracts.lookups.omit({ campaigns: true, tags: true, organizations: true });
/** Whatever changes one of these goes through changeReference. */
async function loadMenus({ db }: Ctx): Promise<z.output<typeof menus>> {
  const named = { select: { id: true, name: true }, orderBy: { name: 'asc' } } as const;
  const active = { where: { isActive: true } };
  const [users, leadStages, dealStages, sources, customFields] = await Promise.all([
    db.user.findMany({ where: { status: 'ACTIVE' }, ...named }),
    db.leadStage.findMany({ ...active, orderBy: { position: 'asc' } }),
    db.dealStage.findMany({ ...active, orderBy: { position: 'asc' } }),
    db.leadSource.findMany({ ...active, ...named }),
    db.customFieldDefinition.findMany({ ...active, orderBy: [{ position: 'asc' }, { label: 'asc' }] }),
  ]);
  return {
    users,
    leadStages: leadStages.map(stageOut),
    dealStages: dealStages.map(stageOut),
    sources,
    customFields: customFields.map(fieldOut),
  };
}

export async function search(ctx: Ctx, text: string): Promise<c.SearchResult[]> {
  requireUser(ctx);
  const has = like(text);
  const digits = text.replace(/\D/g, '');
  const phone = digits.length >= 4 ? [{ phoneNormalized: like(digits) }] : [];
  const live = { archivedAt: null };
  const [leads, deals, contacts, organizations, tasks] = await Promise.all([
    ctx.db.lead.findMany({
      where: {
        ...live,
        ...ownScope(ctx),
        OR: [{ fullName: has }, { emailNormalized: has }, { company: has }, ...phone],
      },
      include: { stage: { select: { name: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 6,
    }),
    ctx.db.deal.findMany({
      where: { ...live, ...ownScope(ctx), name: has },
      include: { stage: { select: { name: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    }),
    ctx.db.contact.findMany({
      where: { AND: [live, contactScope(ctx), { OR: [{ fullName: has }, { emailNormalized: has }, ...phone] }] },
      include: { organization: { select: { name: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    }),
    ctx.db.organization.findMany({ where: { ...live, name: has }, orderBy: { name: 'asc' }, take: 5 }),
    ctx.db.task.findMany({ where: { AND: [taskScope(ctx), { title: has }] }, orderBy: { updatedAt: 'desc' }, take: 5 }),
  ]);
  return [
    ...leads.map((l) => ({
      type: 'lead' as const,
      id: l.id,
      title: l.fullName,
      subtitle: [l.company, l.stage.name].filter(Boolean).join(', '),
    })),
    ...deals.map((d) => ({ type: 'deal' as const, id: d.id, title: d.name, subtitle: d.stage.name })),
    ...contacts.map((x) => ({
      type: 'contact' as const,
      id: x.id,
      title: x.fullName,
      subtitle: x.organization?.name ?? x.email,
    })),
    ...organizations.map((o) => ({ type: 'organization' as const, id: o.id, title: o.name, subtitle: o.industry })),
    ...tasks.map((t) => ({ type: 'task' as const, id: t.id, title: t.title, subtitle: null })),
  ];
}

// ───────────── Saved views ─────────────

const viewInclude = { owner: { select: { name: true } } } as const;
const viewOut = (ctx: Ctx, v: Prisma.SavedViewGetPayload<{ include: typeof viewInclude }>): c.SavedView => ({
  id: v.id,
  recordType: v.recordType,
  name: v.name,
  layout: v.layout as c.SavedView['layout'],
  config: contracts.viewConfig.catch({}).parse(v.config),
  isShared: v.isShared,
  isPinned: v.isPinned,
  ownerId: v.ownerId,
  ownerName: v.owner.name,
  canEdit: v.ownerId === ctx.actor.userId,
});

export async function listViews(ctx: Ctx, recordType?: c.RecordType): Promise<c.SavedView[]> {
  const rows = await ctx.db.savedView.findMany({
    where: { recordType, OR: [{ ownerId: requireUser(ctx) }, { isShared: true }] },
    include: viewInclude,
    orderBy: [{ isPinned: 'desc' }, { name: 'asc' }],
  });
  return rows.map((v) => viewOut(ctx, v));
}
export async function createView(ctx: Ctx, input: z.output<typeof c.savedViewInput>): Promise<c.SavedView> {
  const ownerId = requireUser(ctx);
  if (input.isShared) requirePermission(ctx.actor, 'views.share');
  return ctx.db.$transaction(async (tx) => {
    const view = await tx.savedView.create({ data: { ...input, ownerId }, include: viewInclude });
    await addAudit(tx, ctx, 'view.created', view.id);
    return viewOut(ctx, view);
  });
}
async function ownView(ctx: Ctx, id: string) {
  const view = await ctx.db.savedView.findFirst({
    where: { id, OR: [{ ownerId: requireUser(ctx) }, { isShared: true }] },
  });
  if (!view) throw notFound('View');
  if (view.ownerId !== ctx.actor.userId) throw forbidden('Only the person who saved this view can change it');
}
export async function updateView(ctx: Ctx, id: string, input: z.output<typeof c.savedViewPatch>): Promise<c.SavedView> {
  await ownView(ctx, id);
  if (input.isShared) requirePermission(ctx.actor, 'views.share');
  return ctx.db.$transaction(async (tx) => {
    await addAudit(tx, ctx, 'view.updated', id, { fields: changedFields(input) });
    return viewOut(ctx, await tx.savedView.update({ where: { id }, data: input, include: viewInclude }));
  });
}
export async function deleteView(ctx: Ctx, id: string): Promise<void> {
  await ownView(ctx, id);
  await ctx.db.$transaction(async (tx) => {
    await tx.savedView.delete({ where: { id } });
    await addAudit(tx, ctx, 'view.deleted', id);
  });
}

// ───────────── Notifications and audit ─────────────

export async function listNotifications(
  ctx: Ctx,
  q: z.output<typeof c.notificationQuery>,
): Promise<c.Paged<c.Notification>> {
  const where = { userId: requireUser(ctx), ...(q.unread ? { readAt: null } : {}) };
  const [rows, total] = await Promise.all([
    ctx.db.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
    ctx.db.notification.count({ where }),
  ]);
  const data = rows.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    readAt: isoOrNull(n.readAt),
    createdAt: iso(n.createdAt),
  }));
  return { data, page: q.page, pageSize: q.pageSize, total };
}
/** Marks the given notifications as read, or all of them. */
export async function readNotifications(ctx: Ctx, ids?: string[]): Promise<void> {
  await ctx.db.notification.updateMany({
    where: { userId: requireUser(ctx), readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
}

const RECORD_ENTRIES = new Set(['lead', 'deal', 'contact', 'organization', 'task', 'duplicate']);
export async function listAudit(ctx: Ctx, q: z.output<typeof c.auditQuery>): Promise<c.Paged<c.AuditEntry>> {
  requirePermission(ctx.actor, 'audit.view');
  const where = { entityType: q.entityType, actorId: q.actorId };
  const [rows, total] = await Promise.all([
    ctx.db.auditLog.findMany({
      where,
      include: { actor: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.auditLog.count({ where }),
  ]);
  const seesAll = can(ctx.actor, 'records.read_all');
  /** What an entry says about a record is only for people who may see every record. Others see which fields changed. */
  const visible = (entityType: string, changes: Record<string, unknown>) =>
    seesAll || !RECORD_ENTRIES.has(entityType)
      ? changes
      : Object.fromEntries(Object.entries(changes).filter(([key]) => key === 'fields' || key === 'via'));
  const data = rows.map((a) => ({
    id: a.id,
    actor: a.actor,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    changes: visible(a.entityType, a.changes as Record<string, unknown>),
    createdAt: iso(a.createdAt),
  }));
  return { data, page: q.page, pageSize: q.pageSize, total };
}

// ───────────── Workspace settings ─────────────

export async function getSettings(ctx: Ctx): Promise<c.WorkspaceSettings> {
  requireUser(ctx);
  const { name, defaultCurrency, defaultCountry, timezone, createLeadFromEmail } = await settingsOf(ctx.db);
  return { name, defaultCurrency, defaultCountry, timezone, createLeadFromEmail };
}
export async function updateSettings(ctx: Ctx, input: Partial<c.WorkspaceSettings>): Promise<c.WorkspaceSettings> {
  requirePermission(ctx.actor, 'settings.manage');
  await ctx.db.$transaction(async (tx) => {
    const { id } = await settingsOf(tx);
    await tx.workspace.update({ where: { id }, data: input });
    await addAudit(tx, ctx, 'settings.updated', id, input);
  });
  return getSettings(ctx);
}

// ───────────── Stages ─────────────

/** A unique-key error becomes a message on the name field. */
async function namedUniquely<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw conflict(`Another ${what} already uses this name`, { fields: { name: 'Already in use' } });
    throw error;
  }
}

export async function listLeadStages(ctx: Ctx): Promise<c.LeadStage[]> {
  requireUser(ctx);
  const rows = await ctx.db.leadStage.findMany({
    include: { allowedTo: true, _count: { select: { leads: true } } },
    orderBy: { position: 'asc' },
  });
  return rows.map((s) => ({
    ...stageOut(s),
    isActive: s.isActive,
    isDefault: s.isDefault,
    metricKey: s.metricKey,
    requiredFields: s.requiredFields,
    allowedStageIds: s.allowedTo.map((t) => t.toStageId),
    leadCount: s._count.leads,
  }));
}

export async function saveLeadStage(ctx: Ctx, id: string | null, input: z.output<typeof c.leadStageInput>) {
  requirePermission(ctx.actor, 'settings.manage');
  const { allowedStageIds, ...fields } = input;
  const unknown = fields.requiredFields.filter((f) => !Object.hasOwn(STAGE_REQUIRABLE_FIELDS, f));
  if (unknown.length > 0) throw invalid('That field cannot be required for a stage');
  await namedUniquely('stage', () =>
    changeReference(ctx, async (tx) => {
      const before = id ? await tx.leadStage.findUnique({ where: { id } }) : null;
      if (id && !before) throw notFound('Stage');
      if (before?.isDefault && (!fields.isDefault || !fields.isActive))
        throw conflict('New leads start in this stage. Make another stage the default first.');
      if (fields.isDefault && (fields.category !== 'OPEN' || !fields.isActive))
        throw invalid('New leads must start in an active, open stage');
      if (fields.isDefault) await tx.leadStage.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      // Two stages cannot both count as "contacted"; the latest choice wins.
      if (fields.metricKey)
        await tx.leadStage.updateMany({
          where: { metricKey: fields.metricKey, ...(id ? { id: { not: id } } : {}) },
          data: { metricKey: null },
        });
      const stage = id
        ? await tx.leadStage.update({ where: { id }, data: fields })
        : await tx.leadStage.create({ data: { ...fields, position: await tx.leadStage.count() } });
      const targets = [...new Set(allowedStageIds)].filter((t) => t !== stage.id);
      if ((await tx.leadStage.count({ where: { id: { in: targets } } })) !== targets.length)
        throw invalid('One of the allowed stages no longer exists');
      await tx.leadStageTransition.deleteMany({ where: { fromStageId: stage.id } });
      await tx.leadStageTransition.createMany({
        data: targets.map((toStageId) => ({ fromStageId: stage.id, toStageId })),
      });
      await addAudit(tx, ctx, id ? 'lead_stage.updated' : 'lead_stage.created', stage.id, { name: stage.name });
    }),
  );
  return listLeadStages(ctx);
}

export async function listDealStages(ctx: Ctx): Promise<c.DealStage[]> {
  requireUser(ctx);
  const rows = await ctx.db.dealStage.findMany({
    include: { _count: { select: { deals: true } } },
    orderBy: { position: 'asc' },
  });
  return rows.map((s) => ({
    ...stageOut(s),
    probability: s.probability,
    isActive: s.isActive,
    isDefault: s.isDefault,
    dealCount: s._count.deals,
  }));
}

export async function saveDealStage(ctx: Ctx, id: string | null, input: z.output<typeof c.dealStageInput>) {
  requirePermission(ctx.actor, 'settings.manage');
  await namedUniquely('stage', () =>
    changeReference(ctx, async (tx) => {
      const before = id ? await tx.dealStage.findUnique({ where: { id } }) : null;
      if (id && !before) throw notFound('Stage');
      if (before?.isDefault && (!input.isDefault || !input.isActive))
        throw conflict('New deals start in this stage. Make another stage the default first.');
      if (input.isDefault && (input.category !== 'OPEN' || !input.isActive))
        throw invalid('New deals must start in an active, open stage');
      if (input.isDefault) await tx.dealStage.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      const stage = id
        ? await tx.dealStage.update({ where: { id }, data: input })
        : await tx.dealStage.create({ data: { ...input, position: await tx.dealStage.count() } });
      await addAudit(tx, ctx, id ? 'deal_stage.updated' : 'deal_stage.created', stage.id, { name: stage.name });
    }),
  );
  return listDealStages(ctx);
}

/** A stage that records or history refer to is switched off instead, so nothing is lost. */
export async function deleteStage(ctx: Ctx, kind: 'lead' | 'deal', id: string): Promise<void> {
  requirePermission(ctx.actor, 'settings.manage');
  await changeReference(ctx, async (tx) => {
    const stage =
      kind === 'lead'
        ? await tx.leadStage.findUnique({ where: { id } })
        : await tx.dealStage.findUnique({ where: { id } });
    if (!stage) throw notFound('Stage');
    if (stage.isDefault) throw conflict('Make another stage the default first');
    const used = { OR: [{ toStageId: id }, { fromStageId: id }] };
    const count =
      kind === 'lead'
        ? (await tx.lead.count({ where: { stageId: id } })) + (await tx.leadStageHistory.count({ where: used }))
        : (await tx.deal.count({ where: { stageId: id } })) + (await tx.dealStageHistory.count({ where: used }));
    if (count > 0) throw conflict(`"${stage.name}" has been used, so it cannot be deleted. Switch it off instead.`);
    if (kind === 'lead') await tx.leadStage.delete({ where: { id } });
    else await tx.dealStage.delete({ where: { id } });
    await addAudit(tx, ctx, `${kind}_stage.deleted`, id, { name: stage.name });
  });
}

export async function reorderStages(ctx: Ctx, kind: 'lead' | 'deal', ids: string[]): Promise<void> {
  requirePermission(ctx.actor, 'settings.manage');
  await changeReference(ctx, async (tx) => {
    const model = (kind === 'lead' ? tx.leadStage : tx.dealStage) as typeof tx.leadStage;
    const existing = await model.findMany({ select: { id: true } });
    if (new Set(ids).size !== existing.length || !existing.every((s) => ids.includes(s.id)))
      throw conflict('The stages have changed. Reload and try again.');
    for (const [position, id] of ids.entries()) await model.update({ where: { id }, data: { position } });
    await addAudit(tx, ctx, `${kind}_stage.reordered`, null);
  });
}

// ───────────── Custom fields, sources, campaigns ─────────────

export async function listCustomFields(ctx: Ctx): Promise<c.CustomField[]> {
  requireUser(ctx);
  const rows = await ctx.db.customFieldDefinition.findMany({
    orderBy: [{ recordType: 'asc' }, { position: 'asc' }, { label: 'asc' }],
  });
  return rows.map(fieldOut);
}
export async function createCustomField(ctx: Ctx, input: z.output<typeof c.customFieldInput>): Promise<c.CustomField> {
  requirePermission(ctx.actor, 'settings.manage');
  const base =
    input.label
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'field';
  return changeReference(ctx, async (tx) => {
    const taken = new Set(
      (await tx.customFieldDefinition.findMany({ where: { recordType: input.recordType } })).map((f) => f.key),
    );
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
    const row = await tx.customFieldDefinition.create({ data: { ...input, key, position: taken.size } });
    await addAudit(tx, ctx, 'custom_field.created', row.id, { label: row.label });
    return fieldOut(row);
  });
}
export async function updateCustomField(
  ctx: Ctx,
  id: string,
  input: z.output<typeof c.customFieldPatch>,
): Promise<c.CustomField> {
  requirePermission(ctx.actor, 'settings.manage');
  return changeReference(ctx, async (tx) => {
    const field = await tx.customFieldDefinition.findUnique({ where: { id } });
    if (!field) throw notFound('Field');
    if (field.type === 'SELECT' && input.options?.length === 0)
      throw invalid('Add at least one option', { fields: { options: 'Add at least one option' } });
    const row = await tx.customFieldDefinition.update({ where: { id }, data: input });
    await addAudit(tx, ctx, 'custom_field.updated', id, { fields: changedFields(input) });
    return fieldOut(row);
  });
}

export async function listSources(ctx: Ctx): Promise<c.Source[]> {
  requireUser(ctx);
  const rows = await ctx.db.leadSource.findMany({ orderBy: { name: 'asc' } });
  return rows.map(({ id, key, name, isActive }) => ({ id, key, name, isActive }));
}
export async function saveSource(
  ctx: Ctx,
  id: string | null,
  input: z.output<typeof c.sourceInput>,
): Promise<c.Source> {
  requirePermission(ctx.actor, 'settings.manage');
  return changeReference(ctx, async (tx) => {
    if (id && !(await tx.leadSource.count({ where: { id } }))) throw notFound('Source');
    const twin = await tx.leadSource.findFirst({
      where: { name: { equals: input.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) },
    });
    if (twin) throw conflict('Another source already uses this name', { fields: { name: 'Already in use' } });
    const row = id
      ? await tx.leadSource.update({ where: { id }, data: input })
      : await tx.leadSource.create({ data: { ...input, key: `custom_${crypto.randomUUID().slice(0, 8)}` } });
    await addAudit(tx, ctx, id ? 'source.updated' : 'source.created', row.id, input);
    return { id: row.id, key: row.key, name: row.name, isActive: row.isActive };
  });
}

const campaignOut = (
  x: Prisma.CampaignGetPayload<{ include: { _count: { select: { leads: true } } } }>,
): c.Campaign => ({
  id: x.id,
  name: x.name,
  platform: x.platform,
  externalId: x.externalId,
  budget: x.budget?.toNumber() ?? null,
  leadCount: x._count.leads,
});
const countLeads = { _count: { select: { leads: true } } } as const;
export async function listCampaigns(ctx: Ctx, q: { page: number; pageSize: number }): Promise<c.Paged<c.Campaign>> {
  requirePermission(ctx.actor, 'settings.manage');
  const [rows, total] = await Promise.all([
    ctx.db.campaign.findMany({ include: countLeads, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...pageArgs(q) }),
    ctx.db.campaign.count(),
  ]);
  return { data: rows.map(campaignOut), page: q.page, pageSize: q.pageSize, total };
}
export async function saveCampaign(ctx: Ctx, id: string | null, input: z.output<typeof c.campaignInput>) {
  requirePermission(ctx.actor, 'settings.manage');
  return namedUniquely('campaign on this platform', () =>
    ctx.db.$transaction(async (tx) => {
      if (id && !(await tx.campaign.count({ where: { id } }))) throw notFound('Campaign');
      const row = id
        ? await tx.campaign.update({ where: { id }, data: input, include: countLeads })
        : await tx.campaign.create({ data: input, include: countLeads });
      await addAudit(tx, ctx, id ? 'campaign.updated' : 'campaign.created', row.id, { name: row.name });
      return campaignOut(row);
    }),
  );
}
