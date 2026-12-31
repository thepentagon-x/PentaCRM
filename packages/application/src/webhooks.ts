/** Events that outside services send us. They are stored first and processed by the worker. */
import { ProviderError, type IncomingEvent, type IncomingRequest } from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { ConnectorConnection, Prisma, Tx } from '@pentacrm/database';
import { DomainError, SYSTEM_ACTOR, conflict, forbidden, invalid, notFound, requirePermission } from '@pentacrm/domain';
import { captureLeadIn, fromConnector } from './capture';
import { applyCall } from './calls';
import { USABLE, openConnection, type OpenConnection } from './connections';
import { addAudit, addEvent, iso, isoOrNull, pageArgs, type Ctx, type Deps } from './context';
import { applyMessage } from './messages';

/** Stores new events and hands them to the worker. One that came before is left as it is. */
export async function storeEvents(ctx: Ctx, row: ConnectorConnection, events: IncomingEvent[]): Promise<number> {
  return ctx.db.$transaction(async (tx) => {
    let saved = 0;
    for (const event of events) {
      const created = await tx.webhookEvent.createManyAndReturn({
        data: [
          {
            connectorKey: row.connectorKey,
            connectionId: row.id,
            externalId: event.externalId,
            isTest: event.isTest,
            payload: event.payload as Prisma.InputJsonObject,
          },
        ],
        skipDuplicates: true,
        select: { id: true },
      });
      for (const { id } of created) await addEvent(tx, ctx, 'webhook.received', 'webhook', id);
      saved += created.length;
    }
    await tx.connectorConnection.update({ where: { id: row.id }, data: { lastSyncAt: new Date() } });
    return saved;
  });
}

/** Opens the connection that a request from outside is meant for, and turns refusals into our own errors. */
export async function withWebhook<T>(
  deps: Deps,
  key: string,
  run: (opened: OpenConnection) => T | Promise<T>,
  { name = 'Webhook', refuse = forbidden }: { name?: string; refuse?: (message: string) => DomainError } = {},
): Promise<T> {
  const row = await deps.db.connectorConnection.findFirst({
    where: { connectorKey: key, userId: null, status: { in: ['CONNECTED', 'SYNCING', 'ERROR'] } },
  });
  // The same answer whether the integration is unknown, off or in demo mode.
  if (!row) throw notFound(name);
  try {
    return await run(await openConnection(deps, row.id));
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    throw error.kind === 'auth' ? refuse(error.message) : invalid(error.message);
  }
}

/** A request from the service itself. The connector decides whether it is genuine. */
export const receiveWebhook = (deps: Deps, key: string, request: IncomingRequest): Promise<void> =>
  withWebhook(deps, key, async ({ connector, operations, session, row }) => {
    // One with its own address has its own limits there.
    if (!operations.webhooks || connector.path) throw notFound('Webhook');
    const events = operations.webhooks.receive(session, request);
    if (events.length > 0) await storeEvents({ ...deps, actor: SYSTEM_ACTOR }, row, events);
  });

/** Answers a service that asks whether the address is really ours. */
export const answerWebhookChallenge = (deps: Deps, key: string, query: URLSearchParams): Promise<string> =>
  withWebhook(deps, key, ({ operations, session }) => {
    if (!operations.webhooks?.challenge) throw notFound('Webhook');
    return operations.webhooks.challenge(session, query);
  });

/** Sends an invented event down the same path, to see that it arrives. */
export async function sendSampleEvent(ctx: Ctx, key: string): Promise<void> {
  requirePermission(ctx.actor, 'connectors.manage');
  const row = await ctx.db.connectorConnection.findFirst({
    where: { connectorKey: key, userId: null, status: { in: [...USABLE, 'ERROR'] } },
  });
  if (!row) throw conflict('Connect it first');
  const { operations } = await openConnection(ctx, row.id);
  if (!operations.webhooks) throw invalid('This integration receives no events');
  await storeEvents(ctx, row, [{ ...operations.webhooks.sample(), isTest: true }]);
}

interface Applied {
  leadId: string | null;
  isDuplicate?: boolean;
}
/**
 * Reads what an event means, which may take a request to the service, and returns the change to save.
 * The change runs in a transaction, where nothing may wait for the network.
 */
async function interpret(
  { operations, session, connector, row }: OpenConnection,
  event: { payload: unknown; isTest: boolean },
): Promise<(tx: Tx, ctx: Ctx) => Promise<Applied>> {
  // Test records never count as real ones: they are not reported to ad platforms.
  const from = { connector, row, isTest: event.isTest, isDemo: event.isTest || row.status === 'DEMO' };
  if (operations.messages) {
    const { source, read } = operations.messages;
    const update = read(event.payload);
    return (tx, ctx) => applyMessage(tx, ctx, { ...from, source }, update);
  }
  if (operations.calls) {
    const { source, read, createsLeads } = operations.calls;
    const update = read(event.payload);
    return (tx, ctx) => applyCall(tx, ctx, { ...from, source, createsLeads: createsLeads(session.config) }, update);
  }
  if (!operations.leads) throw new ProviderError('rejected', 'This integration cannot read the event');
  const lead = await operations.leads.read(session, event.payload);
  return async (tx, ctx) => {
    // The same answer can also arrive another way, for example after connecting the service again.
    const { googleLeadId } = lead.touch;
    const earlier = googleLeadId ? await tx.leadTouch.findFirst({ where: { googleLeadId } }) : null;
    if (earlier) return { leadId: earlier.leadId, isDuplicate: true };
    const captured = await fromConnector(tx, lead, row.fieldMapping as Record<string, string>);
    const { id } = await captureLeadIn(
      tx,
      ctx,
      { ...captured, tags: event.isTest ? ['Test'] : [] },
      { activity: `added this lead from ${lead.form ? `the form ${lead.form}` : connector.name}`, isDemo: from.isDemo },
    );
    return { leadId: id };
  };
}

/** Turns a stored event into its record. Running it twice changes nothing. */
export async function processWebhookEvent(deps: Deps, id: string, isLast: boolean): Promise<void> {
  const { count } = await deps.db.webhookEvent.updateMany({
    where: { id, status: { in: ['RECEIVED', 'PROCESSING', 'FAILED'] } },
    data: { status: 'PROCESSING', attempts: { increment: 1 }, error: null },
  });
  if (count === 0) return;
  const event = await deps.db.webhookEvent.findUniqueOrThrow({ where: { id } });
  try {
    if (!event.connectionId) throw new ProviderError('auth', 'This integration is not connected');
    const apply = await interpret(await openConnection(deps, event.connectionId), event);
    await deps.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "WebhookEvent" WHERE id = ${id}::uuid FOR UPDATE`;
      const now = await tx.webhookEvent.findUniqueOrThrow({ where: { id }, select: { status: true } });
      if (now.status !== 'PROCESSING') return;
      const { leadId, isDuplicate } = await apply(tx, { ...deps, actor: SYSTEM_ACTOR });
      await tx.webhookEvent.update({
        where: { id },
        data: { status: isDuplicate ? 'DUPLICATE' : 'PROCESSED', resultLeadId: leadId, processedAt: new Date() },
      });
    });
  } catch (error) {
    const known = error instanceof ProviderError || error instanceof DomainError;
    const final = isLast || (error instanceof ProviderError ? !error.canRetry : error instanceof DomainError);
    // Our own wording. An unexpected error could quote what the person wrote.
    const message = known ? error.message : 'Something went wrong on our side';
    await deps.db.$transaction(async (tx) => {
      const { count } = await tx.webhookEvent.updateMany({
        where: { id, status: 'PROCESSING' },
        data: { status: final ? 'FAILED' : 'RECEIVED', error: message },
      });
      if (final && count > 0)
        await addAudit(tx, { ...deps, actor: SYSTEM_ACTOR }, 'error.event_not_processed', id, {
          message,
          connector: event.connectorKey,
        });
    });
    if (!final || !known) throw error;
  }
}

export async function listWebhookEvents(
  ctx: Ctx,
  key: string,
  q: { page: number; pageSize: number },
): Promise<c.Paged<c.WebhookEvent>> {
  requirePermission(ctx.actor, 'connectors.manage');
  const where = { connectorKey: key };
  const [rows, total] = await Promise.all([
    ctx.db.webhookEvent.findMany({
      where,
      // The payload holds personal data and stays in the database.
      omit: { payload: true },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.webhookEvent.count({ where }),
  ]);
  return {
    data: rows.map(({ connectionId: _connectionId, ...e }) => ({
      ...e,
      receivedAt: iso(e.receivedAt),
      processedAt: isoOrNull(e.processedAt),
    })),
    page: q.page,
    pageSize: q.pageSize,
    total,
  };
}

export async function replayWebhookEvent(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'connectors.manage');
  await ctx.db.$transaction(async (tx) => {
    const { count } = await tx.webhookEvent.updateMany({
      where: { id, status: 'FAILED' },
      data: { status: 'RECEIVED', error: null },
    });
    if (count === 0) {
      if (!(await tx.webhookEvent.count({ where: { id } }))) throw notFound('Event');
      throw conflict('Only an event that failed can be processed again');
    }
    await addAudit(tx, ctx, 'webhook.replayed', id);
    await addEvent(tx, ctx, 'webhook.received', 'webhook', id);
  });
}
