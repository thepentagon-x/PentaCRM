import type * as c from '@pentacrm/contracts';
import type { Deal, DealStage, Prisma, Tx } from '@pentacrm/database';
import { conflict, invalid, normalizeEmail, normalizePhone, notFound, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent, contactScope } from './access';
import {
  difference,
  addActivity,
  addAudit,
  addEvent,
  assertActiveUser,
  changedFields,
  isoOrNull,
  notify,
  ownScope,
  ownerForNew,
  pageArgs,
  settingsOf,
  toDate,
  type Ctx,
} from './context';
import { customInclude, customOut, saveCustomValues } from './custom-fields';
import { dealFilter, like, orderBy } from './filters';
import { rankBetween } from './leads';
import { dealListInclude, dealOut, personRef, stageOut } from './mappers';

export function dealWhere(
  ctx: Ctx,
  q: { search?: string; filter?: c.FilterGroup; archived?: boolean },
): Prisma.DealWhereInput {
  const s = q.search?.trim();
  return {
    AND: [
      ownScope(ctx),
      { archivedAt: q.archived ? { not: null } : null },
      dealFilter(q.filter),
      s ? { OR: [{ name: like(s) }, { organization: { name: like(s) } }, { contact: { fullName: like(s) } }] } : {},
    ],
  };
}

export async function listDeals(ctx: Ctx, q: z.output<typeof c.dealListQuery>): Promise<c.Paged<c.DealListItem>> {
  const where = dealWhere(ctx, q);
  const [rows, total] = await Promise.all([
    ctx.db.deal.findMany({ where, include: dealListInclude(ctx), orderBy: orderBy(q.sort), ...pageArgs(q) }),
    ctx.db.deal.count({ where }),
  ]);
  return { data: rows.map(dealOut), page: q.page, pageSize: q.pageSize, total };
}

export async function dealBoard(ctx: Ctx, q: z.output<typeof c.boardQuery>): Promise<c.DealBoard> {
  const where = dealWhere(ctx, q);
  const [stages, totals] = await Promise.all([
    ctx.db.dealStage.findMany({ where: { isActive: true }, orderBy: { position: 'asc' } }),
    ctx.db.deal.groupBy({ by: ['stageId'], where, _count: true, _sum: { value: true } }),
  ]);
  const columns = await Promise.all(
    stages.map(async (stage) => {
      const total = totals.find((t) => t.stageId === stage.id);
      const items = await ctx.db.deal.findMany({
        where: { AND: [where, { stageId: stage.id }] },
        include: dealListInclude(ctx),
        orderBy: [{ boardRank: 'asc' }, { id: 'desc' }],
        take: q.perStage,
      });
      return {
        stage: stageOut(stage),
        total: total?._count ?? 0,
        totalValue: total?._sum.value?.toNumber() ?? 0,
        items: items.map(dealOut),
      };
    }),
  );
  return { columns };
}

/** `justSaved` works as in getLead. */
export async function getDeal(ctx: Ctx, id: string, options: { justSaved?: boolean } = {}): Promise<c.Deal> {
  const d = await ctx.db.deal.findFirst({
    where: { id, ...(options.justSaved ? {} : ownScope(ctx)) },
    include: {
      ...dealListInclude(ctx),
      ...customInclude,
      lead: { select: { id: true, fullName: true } },
      convertedBy: { select: { id: true, name: true } },
    },
  });
  if (!d) throw notFound('Deal');
  return {
    ...dealOut(d),
    lead: personRef(d.lead),
    convertedBy: d.convertedBy,
    convertedAt: isoOrNull(d.convertedAt),
    description: d.description,
    lostReason: d.lostReason,
    closedAt: isoOrNull(d.closedAt),
    customFields: customOut(d.customValues),
  };
}

async function lockDeal(tx: Tx, ctx: Ctx, id: string, version?: number): Promise<Deal & { stage: DealStage }> {
  await tx.$queryRaw`SELECT id FROM "Deal" WHERE id = ${id}::uuid FOR UPDATE`;
  const deal = await tx.deal.findFirst({ where: { id, ...ownScope(ctx) }, include: { stage: true } });
  if (!deal) throw notFound('Deal');
  if (version !== undefined && version !== deal.version)
    throw conflict('Someone else changed this deal. Reload it and try again.');
  return deal;
}

type CreateDeal = z.output<typeof c.createDealInput>;
export async function createDealIn(
  tx: Tx,
  ctx: Ctx,
  input: CreateDeal,
  from?: { leadId: string; at: Date },
): Promise<string> {
  requirePermission(ctx.actor, 'records.write');
  // A converted lead's contact was matched by the system and may belong to someone else's records.
  if (!from)
    await assertParent(
      tx,
      ctx,
      { contactId: input.contactId, organizationId: input.organizationId },
      { optional: true },
    );
  const settings = await settingsOf(tx);
  const ownerId = from ? (input.ownerId ?? null) : ownerForNew(ctx, input.ownerId);
  if (ownerId && !from) await assertActiveUser(tx, ownerId);
  const stages = await tx.dealStage.findMany({ where: { isActive: true }, orderBy: { position: 'asc' } });
  const stage = input.stageId
    ? stages.find((s) => s.id === input.stageId)
    : (stages.find((s) => s.isDefault) ?? stages[0]);
  if (!stage) throw invalid('Choose a stage', { fields: { stageId: 'Choose a stage' } });
  if (stage.category === 'LOST' && !input.lostReason)
    throw invalid('Say why the deal was lost', { missingFields: ['lostReason'] });
  const now = new Date();
  const deal = await tx.deal.create({
    data: {
      name: input.name,
      organizationId: input.organizationId,
      contactId: input.contactId,
      ownerId,
      leadId: from?.leadId,
      convertedById: from ? ctx.actor.userId : null,
      convertedAt: from?.at,
      value: input.value,
      currency: input.currency ?? settings.defaultCurrency,
      expectedCloseDate: toDate(input.expectedCloseDate),
      stageId: stage.id,
      probability: input.probability ?? stage.probability,
      description: input.description,
      lostReason: input.lostReason,
      closedAt: stage.category === 'OPEN' ? null : now,
      boardRank: await rankBetween(tx, 'deal', stage.id, null, null),
    },
  });
  await saveCustomValues(tx, 'DEAL', { dealId: deal.id }, input.customFields, !from && ctx.actor.userId !== null);
  await tx.dealStageHistory.create({ data: { dealId: deal.id, toStageId: stage.id, changedById: ctx.actor.userId } });
  await addActivity(tx, ctx, { type: 'deal.created', summary: 'created this deal', dealId: deal.id });
  await addAudit(tx, ctx, 'deal.created', deal.id);
  await addEvent(tx, ctx, 'deal.created', 'deal', deal.id);
  if (ownerId)
    await notify(tx, ctx, [ownerId], {
      type: 'deal.assigned',
      title: `The deal ${deal.name} was assigned to you`,
      link: `/deals/${deal.id}`,
    });
  return deal.id;
}

export async function createDeal(ctx: Ctx, input: CreateDeal): Promise<c.Deal> {
  const id = await ctx.db.$transaction((tx) => createDealIn(tx, ctx, input));
  return getDeal(ctx, id);
}

export async function updateDeal(ctx: Ctx, id: string, input: z.output<typeof c.updateDealInput>): Promise<c.Deal> {
  requirePermission(ctx.actor, 'records.write');
  await ctx.db.$transaction(async (tx) => {
    const { version, ownerId, customFields, ...fields } = input;
    const deal = await lockDeal(tx, ctx, id, version);
    await assertParent(
      tx,
      ctx,
      {
        // An unchanged link stays valid even when the person could not choose it today.
        contactId: input.contactId === deal.contactId ? null : input.contactId,
        organizationId: input.organizationId,
      },
      { optional: true },
    );
    const reassigned = ownerId !== undefined && ownerId !== deal.ownerId;
    if (reassigned) requirePermission(ctx.actor, 'records.assign');
    const owner = reassigned && ownerId ? await assertActiveUser(tx, ownerId) : null;
    const saved = await tx.deal.update({
      where: { id },
      data: {
        ...fields,
        expectedCloseDate: toDate(fields.expectedCloseDate),
        ...(reassigned ? { ownerId } : {}),
        version: { increment: 1 },
      },
    });
    await saveCustomValues(tx, 'DEAL', { dealId: id }, customFields, false);
    const changed = changedFields({ ...fields, customFields });
    if (changed.length > 0) {
      await addActivity(tx, ctx, { type: 'deal.updated', summary: 'updated the details', dealId: id });
      const logged = difference(deal, saved, { ...fields, customFields });
      if (logged) await addAudit(tx, ctx, 'deal.updated', id, logged);
      await addEvent(tx, ctx, 'deal.updated', 'deal', id, { fields: changed });
    }
    if (reassigned) {
      await addActivity(tx, ctx, {
        type: 'deal.assigned',
        summary: owner ? `assigned this deal to ${owner.name}` : 'removed the owner',
        dealId: id,
      });
      await addAudit(tx, ctx, 'deal.assigned', id, { from: deal.ownerId, to: ownerId });
      await notify(tx, ctx, [ownerId], {
        type: 'deal.assigned',
        title: `The deal ${deal.name} was assigned to you`,
        link: `/deals/${id}`,
      });
    }
  });
  return getDeal(ctx, id, { justSaved: true });
}

export async function moveDeal(ctx: Ctx, id: string, input: z.output<typeof c.moveInput>): Promise<c.Deal> {
  requirePermission(ctx.actor, 'records.write');
  await ctx.db.$transaction(async (tx) => {
    const deal = await lockDeal(tx, ctx, id, input.version);
    if (deal.archivedAt) throw conflict('Restore this deal before moving it');
    const boardRank = await rankBetween(tx, 'deal', input.stageId, input.beforeId, input.afterId);
    if (deal.stageId === input.stageId) {
      await tx.deal.update({ where: { id }, data: { boardRank } });
      return;
    }
    const to = await tx.dealStage.findUnique({ where: { id: input.stageId } });
    if (!to) throw notFound('Stage');
    if (!to.isActive) throw conflict(`"${to.name}" is disabled`);
    const lostReason = input.lostReason ?? deal.lostReason;
    if (to.category === 'LOST' && !lostReason)
      throw invalid('Say why the deal was lost', { missingFields: ['lostReason'] });
    const now = new Date();
    await tx.deal.update({
      where: { id },
      data: {
        stageId: to.id,
        stageChangedAt: now,
        boardRank,
        probability: to.probability,
        lostReason: to.category === 'LOST' ? lostReason : deal.lostReason,
        closedAt: to.category === 'OPEN' ? null : (deal.closedAt ?? now),
        version: { increment: 1 },
      },
    });
    await tx.dealStageHistory.create({
      data: { dealId: id, fromStageId: deal.stageId, toStageId: to.id, changedById: ctx.actor.userId, changedAt: now },
    });
    await addActivity(tx, ctx, {
      type: 'deal.stage_changed',
      summary: `moved this deal from ${deal.stage.name} to ${to.name}`,
      detail: to.category === 'LOST' ? lostReason : null,
      dealId: id,
    });
    await addAudit(tx, ctx, 'deal.stage_changed', id, { from: deal.stage.name, to: to.name });
    await addEvent(tx, ctx, 'deal.stage_changed', 'deal', id, { from: deal.stageId, to: to.id });
  });
  return getDeal(ctx, id);
}

export async function archiveDeal(ctx: Ctx, id: string, archived: boolean): Promise<void> {
  requirePermission(ctx.actor, 'records.archive');
  await ctx.db.$transaction(async (tx) => {
    const deal = await lockDeal(tx, ctx, id);
    if (!!deal.archivedAt === archived) return;
    const word = archived ? 'archived' : 'restored';
    await tx.deal.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } },
    });
    await addActivity(tx, ctx, { type: `deal.${word}`, summary: `${word} this deal`, dealId: id });
    await addAudit(tx, ctx, `deal.${word}`, id);
  });
}

export async function deleteDeal(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.delete');
  const files = await ctx.db.$transaction(async (tx) => {
    await lockDeal(tx, ctx, id);
    const attachments = await tx.attachment.findMany({ where: { dealId: id }, select: { storageKey: true } });
    await tx.deal.delete({ where: { id } });
    await addAudit(tx, ctx, 'deal.deleted', id);
    return attachments.map((a) => a.storageKey);
  });
  await ctx.files.remove(files);
}

/**
 * Creates a deal from a lead. The contact and organization are the ones chosen, else the lead's own,
 * else an exact match, else new. The lead stays as it is and keeps its history.
 */
export async function convertLead(
  ctx: Ctx,
  leadId: string,
  input: z.output<typeof c.convertLeadInput>,
): Promise<c.Deal> {
  requirePermission(ctx.actor, 'records.write');
  const id = await ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${leadId}::uuid FOR UPDATE`;
    const lead = await tx.lead.findFirst({ where: { id: leadId, ...ownScope(ctx) } });
    if (!lead) throw notFound('Lead');
    if (lead.archivedAt) throw conflict('Restore this lead before creating a deal');
    // A lead can lead to several deals, but a double click must not make the same one twice.
    if (await tx.deal.count({ where: { leadId, name: input.dealName } }))
      throw conflict('This lead already has a deal with this name', { fields: { dealName: 'Already used' } });
    await assertParent(
      tx,
      ctx,
      { contactId: input.contactId, organizationId: input.organizationId },
      { optional: true },
    );

    let organizationId = input.organizationId ?? lead.organizationId;
    if (!organizationId && lead.company) {
      const same = await tx.organization.findFirst({
        where: { name: { equals: lead.company, mode: 'insensitive' }, archivedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      organizationId = same?.id ?? null;
      if (!same) {
        const created = await tx.organization.create({ data: { name: lead.company, isDemo: lead.isDemo } });
        organizationId = created.id;
        await addAudit(tx, ctx, 'organization.created', created.id, { fromLead: leadId });
      }
    }
    let contactId = input.contactId ?? lead.contactId;
    if (!contactId) {
      // Only an exact email, or an exact phone with the same name: a shared office number is not one person.
      const same = await tx.contact.findFirst({
        where: {
          archivedAt: null,
          // Linking opens the contact, so a guessed email must not reach one the actor cannot see already.
          AND: [contactScope(ctx)],
          OR: [
            ...(lead.emailNormalized ? [{ emailNormalized: lead.emailNormalized }] : []),
            ...(lead.phoneNormalized
              ? [
                  {
                    phoneNormalized: lead.phoneNormalized,
                    fullName: { equals: lead.fullName, mode: 'insensitive' as const },
                  },
                ]
              : []),
          ],
        },
        orderBy: { createdAt: 'asc' },
      });
      contactId = lead.emailNormalized || lead.phoneNormalized ? (same?.id ?? null) : null;
      if (!contactId) {
        const settings = await settingsOf(tx);
        const created = await tx.contact.create({
          data: {
            fullName: lead.fullName,
            email: lead.email,
            emailNormalized: normalizeEmail(lead.email),
            phone: lead.phone,
            phoneNormalized: normalizePhone(lead.phone, settings.defaultCountry),
            jobTitle: lead.jobTitle,
            organizationId,
            isDemo: lead.isDemo,
          },
        });
        contactId = created.id;
        await addAudit(tx, ctx, 'contact.created', created.id, { fromLead: leadId });
      }
    }
    await tx.lead.update({ where: { id: leadId }, data: { contactId, organizationId, version: { increment: 1 } } });

    const dealId = await createDealIn(
      tx,
      ctx,
      {
        name: input.dealName,
        value: input.value === undefined ? lead.dealValue?.toNumber() : input.value,
        currency: input.currency ?? lead.currency,
        expectedCloseDate:
          input.expectedCloseDate === undefined
            ? lead.expectedCloseDate?.toISOString().slice(0, 10)
            : input.expectedCloseDate,
        stageId: input.stageId,
        contactId,
        organizationId,
        ownerId: lead.ownerId ?? ctx.actor.userId,
        description: lead.description,
      },
      { leadId, at: new Date() },
    );
    await addActivity(tx, ctx, { type: 'lead.converted', summary: `created the deal ${input.dealName}`, leadId });
    await addAudit(tx, ctx, 'lead.converted', leadId, { dealId });
    return dealId;
  });
  return getDeal(ctx, id);
}
