/**
 * Reporting milestones to an ad platform. Each step is saved in the row itself, so a restart, a lost
 * queue or a repeated job continues where it was and nothing is reported twice.
 */
import {
  ProviderError,
  type ConversionOperations,
  type ConversionSettings,
  type OutgoingConversion,
} from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { ConnectorConnection, ConversionEvent, Prisma } from '@pentacrm/database';
import {
  SYSTEM_ACTOR,
  can,
  conflict,
  consentProblem,
  conversionTransactionId,
  hashedEmail,
  hashedPhone,
  nextStatusCheck,
  nextUpload,
  notFound,
  pickAdIdentifiers,
  requirePermission,
  retryDelay,
  type Milestone,
} from '@pentacrm/domain';
import { assertParent } from './access';
import { USABLE, connectionFailed, openConnection } from './connections';
import { addAudit, addEvent, iso, isoOrNull, ownScope, pageArgs, settingsOf, type Ctx, type Deps } from './context';

const MINUTE = 60_000;
/** A job that has been silent this long was cut off. The same transaction ID makes sending again safe. */
const STUCK = 10 * MINUTE;

interface Target {
  row: ConnectorConnection;
  operations: ConversionOperations<Record<string, unknown>>;
  settings: ConversionSettings;
}
/**
 * Where conversions go, or null when nothing is set up.
 * ponytail: one ad platform. A second one needs its own row for each lead and milestone.
 */
async function target(deps: Deps): Promise<Target | null> {
  const keys = deps.connectors.all.filter((k) => k.capabilities.includes('conversions')).map((k) => k.key);
  const row = await deps.db.connectorConnection.findFirst({
    where: { connectorKey: { in: keys }, userId: null, status: { in: [...USABLE, 'ERROR'] } },
  });
  const connector = row && deps.connectors.get(row.connectorKey);
  const operations = connector && (row.status === 'DEMO' ? connector.demo : connector.live).conversions;
  return row && operations
    ? { row, operations, settings: operations.settings(row.config as Record<string, unknown>) }
    : null;
}

const ORIGINS: Record<string, OutgoingConversion['origin']> = { phone: 'phone', whatsapp: 'message' };

/** Records that a lead reached a milestone. Returns the row, new or not, or null when it is not reported. */
export async function startConversion(deps: Deps, leadId: string, milestone: Milestone): Promise<string | null> {
  const to = await target(deps);
  if (!to?.settings.actionIds[milestone]) return null;
  const lead = await deps.db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return null;
  const occurredAt = { QUALIFIED: lead.qualifiedAt, NOT_QUALIFIED: lead.notQualifiedAt, CLOSED_WON: lead.wonAt }[
    milestone
  ];
  if (!occurredAt) return null;
  // Said outright, because Google fills in the action's default value when there is none.
  const value = milestone === 'NOT_QUALIFIED' ? 0 : lead.dealValue;
  const isDemo = to.row.status === 'DEMO';
  // Invented leads must never teach a real ad account anything.
  if (lead.isDemo && !isDemo) return null;
  const { timezone } = await settingsOf(deps.db);
  await deps.db.conversionEvent.createMany({
    data: [
      {
        leadId,
        milestone,
        transactionId: conversionTransactionId(leadId, milestone),
        conversionActionId: to.settings.actionIds[milestone],
        // When it really happened, however late it is sent.
        occurredAt,
        value,
        currency: value === null ? null : (lead.currency ?? to.settings.currency),
        isDemo,
        nextAttemptAt: nextUpload(to.settings.schedule, new Date(), timezone),
      },
    ],
    // Moving back and forth, or running this twice, finds the row that is already there.
    skipDuplicates: true,
  });
  const row = await deps.db.conversionEvent.findUnique({ where: { leadId_milestone: { leadId, milestone } } });
  return row?.id ?? null;
}

/** Conversions with something to do now. */
export async function dueConversions(deps: Deps, now = new Date()): Promise<string[]> {
  const rows = await deps.db.conversionEvent.findMany({
    where: {
      OR: [
        { status: 'PENDING', nextAttemptAt: { lte: now } },
        { status: 'PROCESSING', lastAttemptAt: { lt: new Date(now.getTime() - STUCK) } },
        { status: 'SUBMITTED', nextStatusCheckAt: { lte: now } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: 500,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Does the next step of one conversion, if it is time: send it, or ask how it ended. */
export async function runConversion(deps: Deps, id: string, now = new Date()): Promise<void> {
  const row = await deps.db.conversionEvent.findUnique({ where: { id } });
  if (row?.status === 'SUBMITTED') await followUp(deps, row, now);
  else if (row?.status === 'PENDING' || row?.status === 'PROCESSING') await upload(deps, id, now);
}

type Update = Prisma.ConversionEventUpdateManyMutationInput;
interface LogEntry {
  kind: 'upload' | 'validate' | 'status_check' | 'retry';
  outcome: string;
  error?: string | null;
  requestId?: string | null;
  httpStatus?: number;
}
/** Saves a step with its history line, unless something else changed the row meanwhile. */
async function save(deps: Deps, row: ConversionEvent, data: Update, log: LogEntry): Promise<void> {
  await deps.db.$transaction(async (tx) => {
    const { count } = await tx.conversionEvent.updateMany({
      where: { id: row.id, status: row.status, attemptCount: row.attemptCount },
      data,
    });
    if (count === 0) return;
    await tx.conversionUploadLog.create({ data: { ...log, conversionId: row.id } });
    if (data.status === 'FAILED' || data.status === 'REQUIRES_ATTENTION')
      await addAudit(tx, { ...deps, actor: SYSTEM_ACTOR }, 'error.conversion_not_sent', row.id, {
        message: log.error ?? log.outcome,
      });
  });
}

/** What will be sent, or the reason it cannot be. */
async function prepare(
  deps: Deps,
  row: ConversionEvent,
  settings: ConversionSettings,
): Promise<OutgoingConversion | { problem: string; status: 'FAILED' | 'REQUIRES_ATTENTION' }> {
  const stop = (problem: string, status: 'FAILED' | 'REQUIRES_ATTENTION' = 'REQUIRES_ATTENTION') => ({
    problem,
    status,
  });
  const lead = row.leadId
    ? await deps.db.lead.findUnique({
        where: { id: row.leadId },
        include: { touches: { orderBy: { occurredAt: 'desc' } }, source: { select: { key: true } } },
      })
    : null;
  if (!lead) return stop('The lead was deleted', 'FAILED');
  const actionId = settings.actionIds[row.milestone];
  if (!actionId) return stop('Enter a conversion action for this milestone in the integration');
  const refused = consentProblem(settings.consentPolicy, lead.adUserDataConsent);
  if (refused) return stop(refused, lead.adUserDataConsent === 'DENIED' ? 'FAILED' : 'REQUIRES_ATTENTION');
  const adIdentifiers = pickAdIdentifiers(lead.touches);
  const emailHash = hashedEmail(lead.email);
  const phoneHash = hashedPhone(lead.phoneNormalized);
  if (!adIdentifiers && !emailHash && !phoneHash)
    return stop('This lead has no click ID, email address or phone number to match');
  return {
    actionId,
    transactionId: row.transactionId,
    occurredAt: row.occurredAt,
    value: row.value?.toNumber() ?? null,
    currency: row.currency,
    origin: ORIGINS[lead.source?.key ?? ''] ?? 'web',
    adIdentifiers,
    emailHash,
    phoneHash,
    consent: { adUserData: lead.adUserDataConsent, adPersonalization: lead.adPersonalizationConsent },
  };
}

async function upload(deps: Deps, id: string, now: Date): Promise<void> {
  // Taken by one worker only, however many try.
  const { count } = await deps.db.conversionEvent.updateMany({
    where: {
      id,
      OR: [
        { status: 'PENDING', nextAttemptAt: { lte: now } },
        { status: 'PROCESSING', lastAttemptAt: { lt: new Date(now.getTime() - STUCK) } },
      ],
    },
    data: { status: 'PROCESSING', lastAttemptAt: now, attemptCount: { increment: 1 }, nextAttemptAt: null },
  });
  if (count === 0) return;
  const row = await deps.db.conversionEvent.findUniqueOrThrow({ where: { id } });
  const fail = (error: string, status: 'FAILED' | 'REQUIRES_ATTENTION', httpStatus?: number) =>
    save(deps, row, { status, error }, { kind: 'upload', outcome: status.toLowerCase(), error, httpStatus });

  const to = await target(deps);
  if (!to) return fail('Connect Google Ads conversions first', 'REQUIRES_ATTENTION');
  // Connecting a real account must not send what was made up while trying the demo.
  if (row.isDemo !== (to.row.status === 'DEMO')) return fail('Recorded in demo mode, so it is not sent', 'FAILED');
  const conversion = await prepare(deps, row, to.settings);
  if ('problem' in conversion) return fail(conversion.problem, conversion.status);

  try {
    const { session } = await openConnection(deps, to.row.id);
    const { requestId, warnings } = await to.operations.upload(session, conversion);
    if (!requestId)
      return await save(
        deps,
        row,
        {
          status: 'REQUIRES_ATTENTION',
          error:
            'Google accepted this as a test and recorded nothing. Switch the integration to Live, then send again.',
          warnings,
        },
        { kind: 'validate', outcome: 'accepted' },
      );
    await save(
      deps,
      row,
      {
        status: 'SUBMITTED',
        requestId,
        conversionActionId: conversion.actionId,
        submittedAt: now,
        statusChecks: 0,
        nextStatusCheckAt: row.isDemo ? new Date(now.getTime() + MINUTE) : nextStatusCheck(now, 0, now),
        warnings,
        error: null,
      },
      { kind: 'upload', outcome: 'accepted', requestId },
    );
  } catch (error) {
    if (!(error instanceof ProviderError)) {
      await tryLater(deps, row, to.settings, now, 'Something went wrong on our side', { kind: 'upload' });
      throw error;
    }
    const { status: httpStatus, retryAfterMs } = error.details;
    if (error.kind === 'auth') {
      await connectionFailed(deps, to.row.id, error);
      return fail('Google Ads has to be connected again', 'REQUIRES_ATTENTION', httpStatus);
    }
    if (!error.canRetry) return fail(error.message, 'FAILED', httpStatus);
    await tryLater(deps, row, to.settings, now, error.message, { kind: 'upload', httpStatus }, retryAfterMs);
  }
}

/** Puts it back in line, a little later each time, until the attempts run out. */
async function tryLater(
  deps: Deps,
  row: ConversionEvent,
  settings: ConversionSettings,
  now: Date,
  error: string,
  log: Omit<LogEntry, 'outcome'>,
  atLeastMs = 0,
): Promise<void> {
  if (row.attemptCount >= settings.maxAttempts)
    return save(deps, row, { status: 'FAILED', error }, { ...log, outcome: 'gave_up', error });
  const wait = Math.max(retryDelay(row.attemptCount, settings.retryDelayMinutes), atLeastMs);
  await save(
    deps,
    row,
    { status: 'PENDING', error, nextAttemptAt: new Date(now.getTime() + wait), nextStatusCheckAt: null },
    { ...log, outcome: 'will_try_again', error },
  );
}

/** Google accepts first and processes later. Only its later answer counts as success. */
async function followUp(deps: Deps, row: ConversionEvent, now: Date): Promise<void> {
  if (!row.requestId || !row.submittedAt || !row.nextStatusCheckAt || row.nextStatusCheckAt > now) return;
  const log = { kind: 'status_check' as const, requestId: row.requestId };
  const checkAgain = async (outcome: string, error?: string, httpStatus?: number) => {
    const next = nextStatusCheck(row.submittedAt ?? now, row.statusChecks + 1, now);
    await save(
      deps,
      row,
      next
        ? { nextStatusCheckAt: next, statusChecks: { increment: 1 } }
        : {
            status: 'REQUIRES_ATTENTION',
            nextStatusCheckAt: null,
            error: 'Google did not confirm this within a day. Look at the conversion action in Google Ads.',
          },
      { ...log, outcome: next ? outcome : 'gave_up', error, httpStatus },
    );
  };
  const to = await target(deps);
  if (!to || row.isDemo !== (to.row.status === 'DEMO')) return checkAgain('not_connected');
  try {
    const { session } = await openConnection(deps, to.row.id);
    const { state, reasons, warnings } = await to.operations.status(session, row.requestId);
    const error = reasons.join('. ');
    const all = [...new Set([...(row.warnings as string[]), ...warnings])];
    if (state === 'processing') return await checkAgain('processing');
    if (state === 'try_again') return await tryLater(deps, row, to.settings, now, error, log, 6 * 60 * MINUTE);
    const done = state === 'succeeded';
    await save(
      deps,
      row,
      {
        status: done ? 'SUCCEEDED' : 'FAILED',
        processedAt: done ? now : null,
        nextStatusCheckAt: null,
        warnings: all,
        error: done ? null : error,
      },
      { ...log, outcome: state, error: done ? null : error },
    );
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.kind === 'auth') await connectionFailed(deps, to.row.id, error);
    // Not knowing is not a failure of the conversion. It stays "submitted" and is asked again.
    await checkAgain('no_answer', error.message, error.details.status);
  }
}

// ───────────── Looking and retrying ─────────────

const include = { lead: { select: { id: true, fullName: true } } } satisfies Prisma.ConversionEventInclude;
const conversionOut = (r: Prisma.ConversionEventGetPayload<{ include: typeof include }>): c.Conversion => ({
  id: r.id,
  lead: r.lead && { id: r.lead.id, name: r.lead.fullName },
  milestone: r.milestone,
  transactionId: r.transactionId,
  conversionActionId: r.conversionActionId,
  occurredAt: iso(r.occurredAt),
  value: r.value?.toNumber() ?? null,
  currency: r.currency,
  status: r.status,
  requestId: r.requestId,
  attemptCount: r.attemptCount,
  lastAttemptAt: isoOrNull(r.lastAttemptAt),
  nextAttemptAt: isoOrNull(r.nextAttemptAt),
  processedAt: isoOrNull(r.processedAt),
  nextStatusCheckAt: isoOrNull(r.nextStatusCheckAt),
  warnings: r.warnings as string[],
  error: r.error,
  isDemo: r.isDemo,
});
/** A role may see conversions without seeing every lead. */
const visible = (ctx: Ctx): Prisma.ConversionEventWhereInput =>
  can(ctx.actor, 'records.read_all') ? {} : { lead: { ...ownScope(ctx) } };

export async function listConversions(
  ctx: Ctx,
  q: { page: number; pageSize: number; status?: c.ConversionStatus; leadId?: string },
): Promise<c.Paged<c.Conversion>> {
  // Whoever can open a lead may see what was reported about it. The full list needs its own permission.
  if (q.leadId) await assertParent(ctx.db, ctx, { leadId: q.leadId });
  else requirePermission(ctx.actor, 'conversions.view');
  const where = { AND: [visible(ctx), { status: q.status, leadId: q.leadId }] };
  const [rows, total] = await Promise.all([
    ctx.db.conversionEvent.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.conversionEvent.count({ where }),
  ]);
  return { data: rows.map(conversionOut), page: q.page, pageSize: q.pageSize, total };
}

export async function getConversion(ctx: Ctx, id: string): Promise<c.Conversion> {
  requirePermission(ctx.actor, 'conversions.view');
  const row = await ctx.db.conversionEvent.findFirst({
    where: { AND: [{ id }, visible(ctx)] },
    include: { ...include, uploads: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 } },
  });
  if (!row) throw notFound('Conversion');
  return {
    ...conversionOut(row),
    logs: row.uploads.map((l) => ({
      id: l.id,
      kind: l.kind,
      outcome: l.outcome,
      error: l.error,
      createdAt: iso(l.createdAt),
    })),
  };
}

/** Someone fixed the cause and wants it sent again. The transaction ID stays, so it can never count twice. */
export async function retryConversion(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'conversions.retry');
  await ctx.db.$transaction(async (tx) => {
    const row = await tx.conversionEvent.findFirst({ where: { AND: [{ id }, visible(ctx)] } });
    if (!row) throw notFound('Conversion');
    const { count } = await tx.conversionEvent.updateMany({
      where: { id, status: { in: ['FAILED', 'REQUIRES_ATTENTION'] } },
      data: { status: 'PENDING', error: null, attemptCount: 0, nextAttemptAt: new Date(), nextStatusCheckAt: null },
    });
    if (count === 0) throw conflict('This conversion is not waiting for a retry');
    await tx.conversionUploadLog.create({ data: { conversionId: id, kind: 'retry', outcome: 'requested' } });
    await addAudit(tx, ctx, 'conversion.retried', id);
    await addEvent(tx, ctx, 'conversion.queued', 'conversion', id);
  });
}
