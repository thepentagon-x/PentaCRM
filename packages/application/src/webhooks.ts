/** Events that outside services send us. They are stored first and processed by the worker. */
import { ProviderError, type IncomingEvent, type IncomingRequest } from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { ConnectorConnection, Prisma } from '@pentacrm/database';
import { DomainError, SYSTEM_ACTOR, conflict, forbidden, invalid, notFound, requirePermission } from '@pentacrm/domain';
import { captureLeadIn, fromConnector } from './capture';
import { USABLE, openConnection } from './connections';
import { addAudit, addEvent, iso, isoOrNull, pageArgs, type Ctx, type Deps } from './context';

/** Stores new events and hands them to the worker. One that came before is left as it is. */
async function store(ctx: Ctx, row: ConnectorConnection, events: IncomingEvent[]): Promise<void> {
  await ctx.db.$transaction(async (tx) => {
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
    }
    await tx.connectorConnection.update({ where: { id: row.id }, data: { lastSyncAt: new Date() } });
  });
}

/** A request from the service itself. The connector decides whether it is genuine. */
export async function receiveWebhook(deps: Deps, key: string, request: IncomingRequest): Promise<void> {
  const row = await deps.db.connectorConnection.findFirst({
    where: { connectorKey: key, userId: null, status: { in: ['CONNECTED', 'SYNCING', 'ERROR'] } },
  });
  // The same answer whether the integration is unknown, off or in demo mode.
  if (!row) throw notFound('Webhook');
  try {
    const { operations, session } = await openConnection(deps, row.id);
    if (!operations.webhooks) throw notFound('Webhook');
    await store({ ...deps, actor: SYSTEM_ACTOR }, row, operations.webhooks.receive(session, request));
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    throw error.kind === 'auth' ? forbidden(error.message) : invalid(error.message);
  }
}

/** Sends an invented event down the same path, to see that it arrives. */
export async function sendSampleEvent(ctx: Ctx, key: string): Promise<void> {
  requirePermission(ctx.actor, 'connectors.manage');
  const row = await ctx.db.connectorConnection.findFirst({
    where: { connectorKey: key, userId: null, status: { in: [...USABLE, 'ERROR'] } },
  });
  if (!row) throw conflict('Connect it first');
  const { operations } = await openConnection(ctx, row.id);
  if (!operations.webhooks) throw invalid('This integration receives no events');
  await store(ctx, row, [{ ...operations.webhooks.sample(), isTest: true }]);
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
    const { operations, session, connector, row } = await openConnection(deps, event.connectionId);
    if (!operations.leads) throw new ProviderError('rejected', 'This integration cannot read the event');
    const lead = await operations.leads.read(session, event.payload);
    await deps.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "WebhookEvent" WHERE id = ${id}::uuid FOR UPDATE`;
      const now = await tx.webhookEvent.findUniqueOrThrow({ where: { id }, select: { status: true } });
      if (now.status !== 'PROCESSING') return;
      // The same answer can also arrive another way, for example after connecting the service again.
      const { googleLeadId } = lead.touch;
      const earlier = googleLeadId ? await tx.leadTouch.findFirst({ where: { googleLeadId } }) : null;
      const leadId =
        earlier?.leadId ??
        (
          await captureLeadIn(
            tx,
            { ...deps, actor: SYSTEM_ACTOR },
            { ...fromConnector(lead), tags: event.isTest ? ['Test'] : [] },
            {
              activity: `added this lead from ${connector.name}`,
              // Test leads never count as real ones: they are not reported to ad platforms.
              isDemo: event.isTest || row.status === 'DEMO',
            },
          )
        ).id;
      await tx.webhookEvent.update({
        where: { id },
        data: { status: earlier ? 'DUPLICATE' : 'PROCESSED', resultLeadId: leadId, processedAt: new Date() },
      });
    });
  } catch (error) {
    const known = error instanceof ProviderError || error instanceof DomainError;
    const final = isLast || (error instanceof ProviderError ? !error.canRetry : error instanceof DomainError);
    await deps.db.webhookEvent.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: final ? 'FAILED' : 'RECEIVED',
        // Our own wording. An unexpected error could quote what the person wrote.
        error: known ? error.message : 'Something went wrong on our side',
      },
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
