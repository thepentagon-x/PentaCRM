/** WhatsApp and similar conversations, grouped by lead. */
import { ProviderError, type MessageUpdate } from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { Message, Tx } from '@pentacrm/database';
import {
  SYSTEM_ACTOR,
  conflict,
  invalid,
  mayWriteFreely,
  nextMessageStatus,
  requirePermission,
} from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent } from './access';
import { leadByPhone, type EventOrigin } from './calls';
import { captureLeadIn } from './capture';
import { askService, connectionFor, openConnection } from './connections';
import { addActivity, addAudit, addEvent, iso, notify, ownScope, requireUser, type Ctx, type Deps } from './context';
import { lockIdentity } from './leads';

const messageOut = (m: Message): c.Message => ({
  id: m.id,
  channel: m.channel,
  direction: m.direction,
  status: m.status,
  body: m.body,
  templateName: m.templateName,
  error: m.error,
  sentAt: iso(m.sentAt),
});

export async function listConversations(ctx: Ctx): Promise<c.Conversation[]> {
  requireUser(ctx);
  // ponytail: the 100 most recent conversations, without pages. Add them when a team outgrows that.
  const rows = await ctx.db.message.findMany({
    where: { lead: { ...ownScope(ctx), archivedAt: null } },
    distinct: ['leadId'],
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 100,
    include: { lead: { select: { id: true, fullName: true, phone: true } } },
  });
  return rows.flatMap((m) =>
    m.lead
      ? [
          {
            lead: { id: m.lead.id, name: m.lead.fullName },
            phone: m.lead.phone,
            last: messageOut(m),
            unanswered: m.direction === 'INBOUND',
          },
        ]
      : [],
  );
}

const lastReceived = async (tx: Tx, leadId: string) =>
  (
    await tx.message.findFirst({
      where: { leadId, direction: 'INBOUND' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    })
  )?.sentAt ?? null;

export async function listMessages(ctx: Ctx, leadId: string): Promise<c.MessageHistory> {
  await assertParent(ctx.db, ctx, { leadId });
  const rows = await ctx.db.message.findMany({
    where: { leadId },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 500,
  });
  const connection = await connectionFor(ctx, 'messages');
  return {
    data: rows.reverse().map(messageOut),
    state: !connection ? 'OFF' : connection.status === 'DEMO' ? 'DEMO' : 'CONNECTED',
    mayWriteFreely: mayWriteFreely(await lastReceived(ctx.db, leadId)),
  };
}

async function templatesOf(ctx: Ctx) {
  const connection = await connectionFor(ctx, 'messages');
  if (!connection) throw conflict('WhatsApp is not connected. An admin can set it up in Integrations.');
  return askService(async () => {
    const { operations, session } = await openConnection(ctx, connection.id);
    return operations.messages ? operations.messages.templates(session) : [];
  });
}
export async function listTemplates(ctx: Ctx): Promise<c.MessageTemplate[]> {
  requirePermission(ctx.actor, 'records.write');
  return templatesOf(ctx);
}

export async function sendMessage(ctx: Ctx, input: z.output<typeof c.sendMessageInput>): Promise<c.Message> {
  requirePermission(ctx.actor, 'records.write');
  requireUser(ctx);
  await assertParent(ctx.db, ctx, { leadId: input.leadId });
  if (!(await connectionFor(ctx, 'messages')))
    throw conflict('WhatsApp is not connected. An admin can set it up in Integrations.');
  const lead = await ctx.db.lead.findUniqueOrThrow({ where: { id: input.leadId } });
  if (!lead.phoneNormalized) throw invalid('This lead has no valid phone number');

  let body = input.body;
  let template: { language: string; values: { name: string; value: string }[] } | undefined;
  if (input.template) {
    const { name, language, values } = input.template;
    const found = (await templatesOf(ctx)).find((t) => t.name === name && t.language === language);
    if (!found) throw invalid('This template no longer exists. Choose another one.');
    if (values.length !== found.variables.length) throw invalid('Fill in every gap of the template');
    const named = found.variables.map((variable, n) => ({ name: variable, value: values[n] ?? '' }));
    template = { language, values: named };
    // What the person will read, for the history.
    body = found.body.replace(/\{\{\s*(\w+)\s*\}\}/g, (gap, key) => named.find((v) => v.name === key)?.value ?? gap);
  } else if (!mayWriteFreely(await lastReceived(ctx.db, lead.id)))
    throw conflict('WhatsApp allows free text only within 24 hours of their last message. Send a template instead.');

  return ctx.db.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        channel: 'whatsapp',
        direction: 'OUTBOUND',
        status: 'QUEUED',
        toNumber: lead.phoneNormalized,
        body,
        templateName: input.template?.name,
        template,
        leadId: lead.id,
        contactId: lead.contactId,
      },
    });
    await addActivity(tx, ctx, { type: 'message.sent', summary: 'sent a WhatsApp message', leadId: lead.id });
    await addAudit(tx, ctx, 'message.queued', message.id);
    await addEvent(tx, ctx, 'message.queued', 'message', message.id);
    return messageOut(message);
  });
}

// ───────────── In the worker ─────────────

const system = (deps: Deps): Ctx => ({ ...deps, actor: SYSTEM_ACTOR });

async function setStatus(
  tx: Tx,
  ctx: Ctx,
  message: Message,
  report: { status: Message['status']; externalId?: string; error?: string | null },
): Promise<void> {
  const status = nextMessageStatus(message.status, report.status);
  await tx.message.update({
    where: { id: message.id },
    data: { status, externalId: report.externalId, ...(status === 'FAILED' ? { error: report.error } : {}) },
  });
  if (status !== 'FAILED' || message.status === 'FAILED') return;
  await addAudit(tx, ctx, 'error.message_not_delivered', message.id, {
    message: report.error ?? 'No reason was given',
  });
  if (!message.leadId) return;
  const lead = await tx.lead.findUnique({ where: { id: message.leadId }, select: { fullName: true, ownerId: true } });
  await notify(tx, ctx, [lead?.ownerId], {
    type: 'message.failed',
    title: `A message to ${lead?.fullName ?? 'a lead'} was not delivered`,
    body: report.error,
    link: `/messages?lead=${message.leadId}`,
    dedupeKey: `message-failed:${message.id}`,
  });
}
const lockMessage = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${id}::uuid FOR UPDATE`;

/**
 * Sends a queued message. When an answer gets lost, the service still reports the delivery with our own ID.
 * That report moves the message on, so the next attempt finds nothing left to send.
 */
export async function sendQueuedMessage(deps: Deps, id: string, isLast: boolean): Promise<void> {
  const message = await deps.db.message.findUnique({ where: { id } });
  if (!message || message.status !== 'QUEUED' || message.externalId || !message.toNumber) return;
  const report = (status: 'SENT' | 'FAILED', values: { externalId?: string; error?: string }) =>
    deps.db.$transaction(async (tx) => {
      await lockMessage(tx, id);
      const now = await tx.message.findUniqueOrThrow({ where: { id } });
      if (status === 'FAILED' && now.externalId) return;
      await setStatus(tx, system(deps), now, { status, ...values });
    });
  try {
    const connection = await connectionFor(deps, 'messages');
    if (!connection) throw new ProviderError('rejected', 'WhatsApp is no longer connected');
    const { operations, session } = await openConnection(deps, connection.id);
    if (!operations.messages) throw new ProviderError('rejected', 'This integration cannot send messages');
    const template = message.template as { language: string; values: { name: string; value: string }[] } | null;
    const sent = await operations.messages.send(session, {
      reference: id,
      to: message.toNumber,
      body: message.body,
      template: template && message.templateName ? { name: message.templateName, ...template } : null,
    });
    await report('SENT', { externalId: sent.id });
  } catch (error) {
    if (!(error instanceof ProviderError)) {
      if (isLast) await report('FAILED', { error: 'Something went wrong on our side' });
      throw error;
    }
    if (isLast || !error.canRetry) await report('FAILED', { error: error.message });
    throw error;
  }
}

/** For a message that no queue holds any more. It may have left, so a person decides whether to send it again. */
export async function closeLostMessage(deps: Deps, id: string): Promise<void> {
  await deps.db.$transaction(async (tx) => {
    await lockMessage(tx, id);
    const now = await tx.message.findUnique({ where: { id } });
    if (now?.status !== 'QUEUED' || now.externalId) return;
    const error = 'We lost track of this message. Check in WhatsApp whether it arrived before you send it again.';
    await setStatus(tx, system(deps), now, { status: 'FAILED', error });
  });
}

const IDENTITY = 'message_user';
/** Saves a message from a person, or the news about one of ours. */
export async function applyMessage(
  tx: Tx,
  ctx: Ctx,
  from: EventOrigin,
  update: MessageUpdate,
): Promise<{ leadId: string | null; isDuplicate?: boolean }> {
  const channel = from.source;
  const unique = { channel_externalId: { channel, externalId: update.id } };
  if (update.kind === 'status') {
    const isOurs = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(update.reference ?? '');
    const found =
      (await tx.message.findUnique({ where: unique })) ??
      (isOurs && update.reference
        ? await tx.message.findFirst({ where: { id: update.reference, channel, direction: 'OUTBOUND' } })
        : null);
    // Sent from another program with the same number.
    if (!found) return { leadId: null };
    await lockMessage(tx, found.id);
    const message = await tx.message.findUniqueOrThrow({ where: { id: found.id } });
    await setStatus(tx, ctx, message, { status: update.status, externalId: update.id, error: update.error });
    return { leadId: message.leadId };
  }

  await lockIdentity(tx, [update.from, update.userId]);
  const earlier = await tx.message.findUnique({ where: unique });
  if (earlier) return { leadId: earlier.leadId, isDuplicate: true };
  const identity = update.userId && {
    connectionId_externalType_externalId: {
      connectionId: from.row.id,
      externalType: IDENTITY,
      externalId: update.userId,
    },
  };
  let lead = update.from ? await leadByPhone(tx, update.from, from.isTest) : null;
  if (!lead && identity) {
    // People can hide their number. The service's own ID still recognises them.
    const known = await tx.externalIdentity.findUnique({ where: identity });
    if (known)
      lead = await tx.lead.findFirst({ where: { id: known.recordId, archivedAt: null }, include: { stage: true } });
  }
  if (!lead) {
    const { id } = await captureLeadIn(
      tx,
      ctx,
      {
        fullName: update.name,
        email: null,
        phone: update.from,
        company: null,
        jobTitle: null,
        submittedAt: update.sentAt,
        sourceKey: from.source,
        adPlatform: update.ad?.platform,
        adGroup: update.ad?.id,
        tags: from.isTest ? ['Test'] : [],
      },
      { activity: `added this lead from ${from.connector.name}`, isDemo: from.isDemo },
    );
    lead = await tx.lead.findUniqueOrThrow({ where: { id }, include: { stage: true } });
  }
  if (identity && update.userId)
    await tx.externalIdentity.upsert({
      where: identity,
      update: { recordId: lead.id },
      create: {
        connectionId: from.row.id,
        externalType: IDENTITY,
        externalId: update.userId,
        recordType: 'lead',
        recordId: lead.id,
      },
    });
  const message = await tx.message.create({
    data: {
      channel,
      externalId: update.id,
      direction: 'INBOUND',
      status: 'RECEIVED',
      fromNumber: update.from,
      body: update.body.replaceAll('\0', '').slice(0, 10_000),
      sentAt: update.sentAt,
      leadId: lead.id,
      contactId: lead.contactId,
    },
  });
  await addActivity(tx, ctx, {
    type: 'message.received',
    summary: 'received a WhatsApp message',
    leadId: lead.id,
    occurredAt: update.sentAt,
  });
  await notify(tx, ctx, [lead.ownerId], {
    type: 'message.received',
    title: `${lead.fullName} sent a message`,
    link: `/messages?lead=${lead.id}`,
    dedupeKey: `message:${message.id}`,
  });
  await addEvent(tx, ctx, 'message.received', 'message', message.id, { leadId: lead.id });
  return { leadId: lead.id };
}
