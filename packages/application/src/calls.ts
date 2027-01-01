/** Phone calls: starting them, and logging what the phone service reports. */
import { ProviderError, type CallUpdate, type Connector } from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { CallLog, ConnectorConnection, Tx } from '@pentacrm/database';
import { SYSTEM_ACTOR, conflict, invalid, nextCallStatus, notFound, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent } from './access';
import { captureLeadIn } from './capture';
import { askService, connectionFor, openConnection, webhookUrl } from './connections';
import { addActivity, addAudit, addEvent, notify, ownScope, requireUser, type Ctx, type Deps } from './context';
import { lockIdentity } from './leads';

/** Where an event came from. */
export interface EventOrigin {
  connector: Connector;
  row: ConnectorConnection;
  /** The key of the lead source for people who are new. */
  source: string;
  isTest: boolean;
  isDemo: boolean;
}

/**
 * The lead a number belongs to. A conversation stays where it is: adding another lead with the same number
 * must not move a customer's messages and calls to someone else.
 */
export async function leadByPhone(tx: Tx, phone: string, isTest: boolean) {
  const leads = await tx.lead.findMany({
    // A test event must not end up in the history of a real person.
    where: { phoneNormalized: phone, archivedAt: null, ...(isTest ? { isDemo: true } : {}) },
    orderBy: { createdAt: 'asc' },
    select: { id: true, fullName: true, ownerId: true, contactId: true, stage: { select: { category: true } } },
  });
  // Someone who comes back after a lead that led nowhere belongs to the new one.
  const open = leads.filter((l) => l.stage.category !== 'LOST' && l.stage.category !== 'NOT_QUALIFIED');
  if (open.length < 2) return open[0] ?? leads.at(-1) ?? null;
  // Only what this number really sent counts. Calls that people log or start prove nothing.
  const where = {
    leadId: { in: open.map((l) => l.id) },
    direction: 'INBOUND' as const,
    fromNumber: phone,
    externalId: { not: null },
  };
  const message = await tx.message.findFirst({
    where,
    orderBy: { sentAt: 'desc' },
    select: { leadId: true, sentAt: true },
  });
  const call = await tx.callLog.findFirst({
    where: { ...where, provider: { not: 'manual' } },
    orderBy: { startedAt: 'desc' },
    select: { leadId: true, startedAt: true },
  });
  const latest = message && (!call || message.sentAt > call.startedAt) ? message : call;
  return open.find((l) => l.id === latest?.leadId) ?? open[0] ?? null;
}

const hasEnded = (status: CallLog['status']) => status !== 'RINGING' && status !== 'IN_PROGRESS';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Saves one report about a call. Reports come in any order, and some come twice. */
export async function applyCall(
  tx: Tx,
  ctx: Ctx,
  from: EventOrigin & { createsLeads: boolean },
  update: CallUpdate,
): Promise<{ leadId: string | null }> {
  const provider = from.row.status === 'DEMO' ? 'demo' : from.connector.key;
  // Both sides of a call are reported at the same moment.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`call:${update.reference ?? update.id}`}, 0))`;
  const known =
    (update.reference && UUID.test(update.reference)
      ? await tx.callLog.findFirst({ where: { id: update.reference, provider } })
      : null) ?? (await tx.callLog.findUnique({ where: { provider_externalId: { provider, externalId: update.id } } }));

  if (known) {
    const status = update.status ? nextCallStatus(known.status, update.status, update.isIndirect) : known.status;
    // The colleague's side is longer than the conversation, so it counts only when it decided the result.
    const counts = !update.isIndirect || (status === 'COMPLETED' && known.status !== 'COMPLETED');
    await tx.callLog.update({
      where: { id: known.id },
      data: {
        status,
        externalId: update.id,
        durationSec: counts && update.durationSec !== null ? update.durationSec : undefined,
        recordingId: update.recordingId ?? undefined,
      },
    });
    if (!hasEnded(known.status) && hasEnded(status)) await callEnded(tx, ctx, { ...known, status });
    return { leadId: known.leadId };
  }

  // Something about a call that the CRM did not log, for example between two other people.
  const inbound = update.direction === 'INBOUND';
  const customer = inbound ? update.from : update.to;
  if (!update.status || !customer) return { leadId: null };
  await lockIdentity(tx, [customer]);
  let lead = await leadByPhone(tx, customer, from.isTest);
  if (!lead && inbound && from.createsLeads) {
    const { id } = await captureLeadIn(
      tx,
      ctx,
      {
        fullName: null,
        email: null,
        phone: customer,
        company: null,
        jobTitle: null,
        submittedAt: update.startedAt,
        sourceKey: from.source,
        tags: from.isTest ? ['Test'] : [],
      },
      { activity: 'added this lead from a phone call', isDemo: from.isDemo },
    );
    lead = await tx.lead.findUniqueOrThrow({ where: { id }, include: { stage: true } });
  }
  if (!lead) return { leadId: null };
  const call = await tx.callLog.create({
    data: {
      provider,
      externalId: update.id,
      direction: update.direction,
      status: update.status,
      fromNumber: update.from,
      toNumber: update.to,
      durationSec: update.durationSec ?? 0,
      startedAt: update.startedAt ?? undefined,
      recordingId: update.recordingId,
      // Without the contact, which more people may open than this lead.
      leadId: lead.id,
    },
  });
  if (hasEnded(call.status)) await callEnded(tx, ctx, call);
  return { leadId: lead.id };
}

async function callEnded(tx: Tx, ctx: Ctx, call: CallLog): Promise<void> {
  const answered = call.status === 'COMPLETED';
  const missed = call.direction === 'INBOUND' && !answered;
  await addActivity(
    tx,
    { ...ctx, actor: { ...ctx.actor, userId: call.userId } },
    {
      type: missed ? 'call.missed' : 'call.logged',
      summary:
        call.direction === 'INBOUND'
          ? missed
            ? 'missed a call from this person'
            : 'received a call'
          : answered
            ? 'made a call'
            : 'made a call that was not answered',
      leadId: call.leadId,
      dealId: call.dealId,
      contactId: call.leadId || call.dealId ? null : call.contactId,
    },
  );
  if (!missed || !call.leadId) return;
  const lead = await tx.lead.findUnique({ where: { id: call.leadId }, select: { fullName: true, ownerId: true } });
  await notify(tx, ctx, [lead?.ownerId], {
    type: 'call.missed',
    title: `Missed call from ${lead?.fullName ?? 'a lead'}`,
    link: `/leads/${call.leadId}`,
    dedupeKey: `call-missed:${call.id}`,
  });
}

// ───────────── Starting a call ─────────────

export async function startCall(ctx: Ctx, input: z.output<typeof c.startCallInput>): Promise<{ id: string }> {
  requirePermission(ctx.actor, 'records.write');
  const userId = requireUser(ctx);
  await assertParent(ctx.db, ctx, input);
  const connection = await connectionFor(ctx, 'calls');
  if (!connection) throw conflict('Phone calls are not connected. An admin can set them up in Integrations.');
  const { phone } = await ctx.db.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true } });
  if (!phone) throw conflict('Add your phone number in your profile first. It rings before the customer’s does.');

  const lead = input.leadId ? await ctx.db.lead.findUnique({ where: { id: input.leadId } }) : null;
  const deal = input.dealId
    ? await ctx.db.deal.findUnique({ where: { id: input.dealId }, include: { contact: true } })
    : null;
  // The lead behind a deal can belong to a colleague.
  const dealLead = deal?.leadId ? await ctx.db.lead.findFirst({ where: { id: deal.leadId, ...ownScope(ctx) } }) : null;
  const contact = input.contactId ? await ctx.db.contact.findUnique({ where: { id: input.contactId } }) : null;
  const toNumber = [lead, contact, deal?.contact, dealLead].find((r) => r?.phoneNormalized)?.phoneNormalized;
  if (!toNumber) throw invalid('This record has no valid phone number');
  return ctx.db.$transaction(async (tx) => {
    const call = await tx.callLog.create({
      data: {
        ...input,
        contactId: input.leadId || input.dealId ? null : input.contactId,
        provider: connection.status === 'DEMO' ? 'demo' : connection.connectorKey,
        direction: 'OUTBOUND',
        status: 'RINGING',
        fromNumber: phone,
        toNumber,
        userId,
      },
    });
    await addAudit(tx, ctx, 'call.started', call.id);
    await addEvent(tx, ctx, 'call.requested', 'call', call.id);
    return { id: call.id };
  });
}

/** Asks the service to ring. Only ever once: a second attempt could ring people who are already talking. */
export async function startQueuedCall(deps: Deps, id: string): Promise<void> {
  const { count } = await deps.db.callLog.updateMany({
    where: { id, status: 'RINGING', externalId: null },
    data: { externalId: `starting-${id}` },
  });
  if (count === 0) return;
  const call = await deps.db.callLog.findUniqueOrThrow({ where: { id } });
  const ctx: Ctx = { ...deps, actor: SYSTEM_ACTOR };
  try {
    const connection = await connectionFor(deps, 'calls');
    if (!connection || !call.fromNumber || !call.toNumber)
      throw new ProviderError('rejected', 'Phone calls are no longer connected');
    const { operations, session } = await openConnection(deps, connection.id);
    if (!operations.calls) throw new ProviderError('rejected', 'This integration cannot start calls');
    const started = await operations.calls.start(session, {
      reference: id,
      agentNumber: call.fromNumber,
      customerNumber: call.toNumber,
      webhookUrl: webhookUrl(deps, connection.connectorKey),
    });
    await deps.db.$transaction(async (tx) => {
      await tx.callLog.update({ where: { id }, data: { externalId: started.id } });
      // The first report can be faster than this answer, so only a call that still rings is changed.
      if (hasEnded(started.status)) {
        await tx.callLog.updateMany({ where: { id, status: 'RINGING' }, data: { status: started.status } });
        await callEnded(tx, ctx, { ...call, status: started.status });
      }
    });
  } catch (error) {
    const reason = error instanceof ProviderError ? error.message : 'Something went wrong on our side';
    await deps.db.$transaction(async (tx) => {
      const failed = await tx.callLog.updateMany({
        where: { id, status: 'RINGING' },
        data: { status: 'FAILED', summary: reason },
      });
      if (failed.count === 0) return;
      await addAudit(tx, ctx, 'error.call_not_started', id, { message: reason });
      await notify(tx, ctx, [call.userId], {
        type: 'call.failed',
        title: 'Your call could not be started',
        body: reason,
        link: call.leadId ? `/leads/${call.leadId}` : call.dealId ? `/deals/${call.dealId}` : undefined,
        dedupeKey: `call-failed:${id}`,
      });
    });
    if (!(error instanceof ProviderError)) throw error;
  }
}

/** A call whose end was never reported must not ring forever. */
export const closeStaleCalls = (deps: Deps, now = new Date()) =>
  deps.db.callLog.updateMany({
    where: {
      status: { in: ['RINGING', 'IN_PROGRESS'] },
      provider: { not: 'manual' },
      startedAt: { lt: new Date(now.getTime() - 6 * 3_600_000) },
    },
    data: { status: 'FAILED', summary: 'The phone service did not report how this call ended' },
  });

/** Whoever may see the call may hear it. The file is fetched from the service and not kept. */
export async function openRecording(ctx: Ctx, id: string): Promise<Buffer> {
  const call = await ctx.db.callLog.findUnique({ where: { id } });
  const parent = call && { leadId: call.leadId, dealId: call.dealId, contactId: call.leadId ? null : call.contactId };
  if (!call?.recordingId || !parent || !Object.values(parent).some(Boolean)) throw notFound('Recording');
  const { recordingId } = call;
  await assertParent(ctx.db, ctx, parent);
  const connection = await ctx.db.connectorConnection.findFirst({
    where: { connectorKey: call.provider, userId: null },
  });
  if (!connection) throw notFound('Recording');
  return askService(async () => {
    const { operations, session } = await openConnection(ctx, connection.id);
    if (!operations.calls) throw notFound('Recording');
    return operations.calls.readRecording(session, recordingId);
  });
}
