import {
  checkConnection,
  cleanUp,
  closeLostMessage,
  closeStaleCalls,
  dueConversions,
  dueExecutions,
  processWebhookEvent,
  recordError,
  runConversion,
  runExecution,
  runImport,
  sendQueuedEmail,
  sendQueuedMessage,
  sendReminders,
  sendReports,
  sortNewLead,
  startAutomations,
  startConversion,
  startQueuedCall,
  startScheduled,
  syncConnection,
  unfinishedWork,
  type Deps,
} from '@pentacrm/application';
import { ProviderError } from '@pentacrm/connector-sdk';
import { TRIGGERS } from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import { SYSTEM_ACTOR, type Milestone } from '@pentacrm/domain';
import { Queue, UnrecoverableError, Worker, type ConnectionOptions, type Job, type JobsOptions } from 'bullmq';
import type { Logger } from 'pino';

export interface EventJob {
  id: string;
  type: string;
  entityId: string;
  depth: number;
  payload: unknown;
}

const RETRY: JobsOptions = {
  attempts: 6,
  backoff: { type: 'custom' },
  removeOnComplete: { age: 24 * 3600 },
  // Failed jobs stay for a week, so they can be looked at and retried.
  removeOnFail: { age: 7 * 24 * 3600 },
};
/** Waits as long as the service asked for, otherwise longer each time. */
const backoffStrategy = (attempt: number, _type?: string, error?: Error) =>
  Math.max(5_000 * 2 ** (attempt - 1), (error instanceof ProviderError && error.details.retryAfterMs) || 0);

const QUEUES = ['imports', 'sync', 'outbound', 'inbound', 'conversions', 'automations', 'ai'] as const;
type QueueName = (typeof QUEUES)[number];
/** Which queue an event goes to. Anything an automation can wait for goes to that queue as well. */
const ROUTES: Record<string, QueueName | undefined> = {
  'import.requested': 'imports',
  'connector.sync': 'sync',
  'email.queued': 'outbound',
  'message.queued': 'outbound',
  'call.requested': 'outbound',
  'webhook.received': 'inbound',
  'lead.qualified': 'conversions',
  'lead.not_qualified': 'conversions',
  'lead.won': 'conversions',
  'conversion.queued': 'conversions',
  'lead.created': 'ai',
};
/** The event ID is the job ID, so a queue takes each event once. */
const jobOptions = (event: EventJob): JobsOptions =>
  event.type === 'connector.sync'
    ? // One sync at a time for each connection: while one waits or runs, asking again adds nothing.
      { jobId: `sync-${event.entityId}`, attempts: 4, removeOnComplete: true, removeOnFail: true }
    : { jobId: event.id };

/** Moves events saved with their change from the database to the queues. Stopping halfway repeats, never loses. */
export async function relayEvents(
  deps: Deps,
  add: (queue: QueueName, job: EventJob) => Promise<unknown>,
): Promise<number> {
  return deps.db.$transaction(async (tx: Tx) => {
    const events = await tx.$queryRaw<EventJob[]>`
      SELECT id, type, "entityId", depth, payload FROM "OutboxEvent"
      WHERE "publishedAt" IS NULL ORDER BY "createdAt", id LIMIT 200 FOR UPDATE SKIP LOCKED`;
    for (const event of events) {
      const queue = ROUTES[event.type];
      if (queue) await add(queue, event);
      if (event.type in TRIGGERS) await add('automations', event);
    }
    if (events.length > 0)
      await tx.outboxEvent.updateMany({
        where: { id: { in: events.map((e) => e.id) } },
        data: { publishedAt: new Date() },
      });
    return events.length;
  });
}

/** A refusal gives the same answer next time, so the queue is told not to try again. */
async function givingUp<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProviderError && !error.canRetry) throw new UnrecoverableError(error.message);
    throw error;
  }
}

/** Shared connections, and those of people whose account is on. */
const ACTIVE_OWNER: Prisma.ConnectorConnectionWhereInput = {
  OR: [{ userId: null }, { user: { status: 'ACTIVE' } }],
};

const MILESTONES: Record<string, Milestone | undefined> = {
  'lead.qualified': 'QUALIFIED',
  'lead.not_qualified': 'NOT_QUALIFIED',
  'lead.won': 'CLOSED_WON',
};
/** A lead event first records the conversion. Everything else about it is kept in its own row. */
async function conversionJob(deps: Deps, { type, entityId }: EventJob): Promise<void> {
  const milestone = MILESTONES[type];
  const id = milestone ? await startConversion(deps, entityId, milestone) : entityId;
  if (id) await runConversion(deps, id);
}

/**
 * Picks up work that no queue knows about, because Redis lost its data or a backup was restored. The database is read
 * first: work that ends in between is then only asked for once more, and does nothing.
 */
export async function recoverLost(deps: Deps, queues: Record<QueueName, Queue>, before: Date): Promise<number> {
  const work = await unfinishedWork(deps, before);
  if ([work.emails, work.messages, work.imports, work.webhooks].every((ids) => ids.length === 0)) return 0;
  const held = new Set(work.waiting);
  for (const queue of [queues.outbound, queues.imports, queues.inbound])
    for (const job of await queue.getJobs(['waiting', 'active', 'delayed', 'prioritized']))
      held.add((job.data as EventJob).entityId);
  const lost = (ids: string[]) => ids.filter((id) => !held.has(id));
  const again = async (queue: QueueName, type: string, ids: string[]) => {
    for (const id of ids)
      await queues[queue].add(type, { id, type, entityId: id, depth: 0, payload: {} } satisfies EventJob, {
        jobId: `again-${id}`,
        removeOnComplete: true,
        removeOnFail: true,
      });
    return ids.length;
  };
  const messages = lost(work.messages);
  for (const id of messages) await closeLostMessage(deps, id);
  return (
    messages.length +
    (await again('outbound', 'email.again', lost(work.emails))) +
    (await again('imports', 'import.again', lost(work.imports))) +
    (await again('inbound', 'webhook.again', lost(work.webhooks)))
  );
}

/** Everything that leaves for a person. */
function outboundJob(deps: Deps, { type, entityId }: EventJob, attempt: number, isLast: boolean): Promise<void> {
  if (type === 'message.queued') return sendQueuedMessage(deps, entityId, isLast);
  if (type === 'call.requested') return startQueuedCall(deps, entityId);
  // One that was lost may have left already, so its first attempt here counts as the second.
  return sendQueuedEmail(deps, entityId, type === 'email.again' ? attempt + 1 : attempt, isLast);
}

/** Asks for the next step of rows that are due. While one waits in the queue, asking again adds nothing. */
async function addDue(queue: Queue, type: string, ids: string[]): Promise<number> {
  for (const id of ids)
    await queue.add(type, { id, type, entityId: id, depth: 0, payload: {} } satisfies EventJob, {
      jobId: `due-${id}`,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
  return ids.length;
}

/** Asks for a sync of every connection of these connectors. */
async function syncAll(deps: Deps, queues: Record<QueueName, Queue>, connectors: Deps['connectors']['all']) {
  const rows = await deps.db.connectorConnection.findMany({
    where: {
      connectorKey: { in: connectors.filter((c) => c.capabilities.includes('sync')).map((c) => c.key) },
      status: { in: ['CONNECTED', 'SYNCING'] },
      ...ACTIVE_OWNER,
    },
    select: { id: true },
  });
  for (const { id } of rows) {
    const event = { id, type: 'connector.sync', entityId: id, depth: 0, payload: {} };
    await queues.sync.add(event.type, event, jobOptions(event));
  }
  return rows.length;
}

/** Repeating work. One worker at a time takes each turn, however many are running. */
const TIMERS: Record<
  string,
  { every: number; run: (deps: Deps, queues: Record<QueueName, Queue>) => Promise<number> }
> = {
  reminders: { every: 60_000, run: (deps) => sendReminders(deps) },
  'sync-all': {
    every: 120_000,
    run: (deps, queues) =>
      syncAll(
        deps,
        queues,
        deps.connectors.all.filter((c) => !c.capabilities.includes('webhooks')),
      ),
  },
  /** These services tell us at once. This finds what did not arrive, without using up their limits. */
  'sync-missed': {
    every: 900_000,
    run: (deps, queues) =>
      syncAll(
        deps,
        queues,
        deps.connectors.all.filter((c) => c.capabilities.includes('webhooks')),
      ),
  },
  /** Scheduled uploads, later attempts, and asking how accepted uploads ended. */
  conversions: {
    every: 30_000,
    run: async (deps, queues) => addDue(queues.conversions, 'conversion.due', await dueConversions(deps)),
  },
  /** Schedules whose time has come, waits that are over, and runs to try again. */
  automations: {
    every: 15_000,
    async run(deps, queues) {
      await startScheduled(deps);
      return addDue(queues.automations, 'automation.due', await dueExecutions(deps));
    },
  },
  'clean-up': { every: 6 * 3_600_000, run: (deps) => cleanUp(deps) },
  recover: {
    every: 300_000,
    run: (deps, queues) => recoverLost(deps, queues, new Date(Date.now() - 600_000)),
  },
  reports: { every: 60_000, run: (deps) => sendReports(deps) },
  'check-all': {
    every: 3_600_000,
    async run(deps) {
      const rows = await deps.db.connectorConnection.findMany({
        where: { status: { in: ['CONNECTED', 'ERROR'] }, secretsEncrypted: { not: null }, ...ACTIVE_OWNER },
        select: { id: true },
      });
      // Each result is saved with its connection. One that fails must not stop the others.
      for (const { id } of rows) await checkConnection(deps, id).catch(() => undefined);
      await closeStaleCalls(deps);
      return rows.length;
    },
  },
};

export async function startJobs(
  deps: Deps,
  connection: ConnectionOptions,
  log: Logger,
  { prefix = 'pentacrm', providerCallsPerMinute = 300 } = {},
) {
  const queue = (name: string) => new Queue(name, { connection, prefix, defaultJobOptions: RETRY });
  const queues = Object.fromEntries(QUEUES.map((name) => [name, queue(name)])) as Record<QueueName, Queue>;
  const timers = new Queue('timers', { connection, prefix });
  const setTimers = async () => {
    for (const [name, { every }] of Object.entries(TIMERS))
      await timers.upsertJobScheduler(name, { every }, { opts: { removeOnComplete: 10, removeOnFail: 50 } });
  };
  await setTimers();
  // The timers live in Redis. If it loses its data while we run, they have to be set again.
  const timerCheck = setInterval(() => {
    void timers
      .getJobSchedulersCount()
      .then((count) => (count < Object.keys(TIMERS).length ? setTimers() : undefined))
      .catch(() => undefined);
  }, 60_000);

  const options = { connection, prefix, settings: { backoffStrategy } };
  const limiter = { max: providerCallsPerMinute, duration: 60_000 };
  const isLast = (job: Job) => job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
  const workers = [
    new Worker<EventJob>('imports', (job) => runImport(deps, job.data.entityId), { ...options, concurrency: 1 }),
    new Worker<EventJob>('sync', (job) => givingUp(() => syncConnection(deps, job.data.entityId)), {
      ...options,
      concurrency: 4,
      limiter,
    }),
    new Worker<EventJob>(
      'outbound',
      (job) => givingUp(() => outboundJob(deps, job.data, job.attemptsMade + 1, isLast(job))),
      { ...options, concurrency: 5, limiter },
    ),
    new Worker<EventJob>('inbound', (job) => processWebhookEvent(deps, job.data.entityId, isLast(job)), {
      ...options,
      concurrency: 5,
      limiter,
    }),
    new Worker<EventJob>('conversions', (job) => conversionJob(deps, job.data), {
      ...options,
      concurrency: 5,
      limiter,
    }),
    new Worker<EventJob>(
      'automations',
      ({ data }) => (data.type === 'automation.due' ? runExecution(deps, data.entityId) : startAutomations(deps, data)),
      { ...options, concurrency: 5 },
    ),
    new Worker<EventJob>('ai', ({ data }) => sortNewLead(deps, data.entityId), { ...options, concurrency: 2 }),
    new Worker(
      'timers',
      async (job) => {
        const timer = TIMERS[job.name];
        if (!timer) throw new UnrecoverableError(`No handler for ${job.name}`);
        return timer.run(deps, queues);
      },
      { ...options, concurrency: 2 },
    ),
  ];
  // ponytail: each worker process remembers this for itself, so two of them can write the same problem twice an hour.
  const recorded = new Map<string, number>();
  /** Adds a job that was given up to the audit log. Problems with outside services are already there. */
  function recordFailedJob(queueName: string, job: Job, error: Error): void {
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    if (error instanceof UnrecoverableError || (error instanceof ProviderError && queueName !== 'sync')) return;
    const entityId = (job.data as Partial<EventJob> | undefined)?.entityId ?? null;
    // Repeating work fails again every few seconds. Once an hour is enough.
    const key = [queueName, job.name, entityId, error.name].join();
    if (Date.now() - (recorded.get(key) ?? 0) < 3_600_000) return;
    if (recorded.size > 1000) recorded.clear();
    recorded.set(key, Date.now());
    void recordError({ ...deps, actor: SYSTEM_ACTOR }, 'background_job_failed', entityId, {
      message: error instanceof ProviderError ? error.message : 'Something went wrong on our side',
      where: `${queueName}: ${job.name}`,
      name: error.name,
    });
  }
  for (const worker of workers) {
    worker.on('failed', (job: Job | undefined, error) => {
      // The kind of error only: a database message can quote the values it was given.
      log.error({ queue: worker.name, job: job?.id, attempt: job?.attemptsMade, error: error.name }, 'job failed');
      if (job) recordFailedJob(worker.name, job, error);
      if (worker.name === 'imports' && job && job.attemptsMade >= (job.opts.attempts ?? 1))
        void deps.db.importJob
          .updateMany({
            where: { id: (job.data as EventJob).entityId, status: { in: ['PENDING', 'RUNNING'] } },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              errors: [{ row: 0, message: 'The import stopped because of a problem on our side' }],
            },
          })
          .catch(() => log.error('could not record a failed import'));
    });
    worker.on('error', (error) => log.error({ queue: worker.name, error: error.name }, 'worker error'));
  }

  let stopping = false;
  let wake = () => {};
  const relay = (async () => {
    while (!stopping) {
      const moved = await relayEvents(deps, (name, event) =>
        queues[name].add(event.type, event, jobOptions(event)),
      ).catch((error: unknown) => {
        log.error({ error: error instanceof Error ? error.name : 'unknown' }, 'events could not be published');
        return 0;
      });
      if (moved === 0)
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 1000);
        });
    }
  })();

  const all = [...Object.values(queues), timers];
  async function stop() {
    stopping = true;
    clearInterval(timerCheck);
    wake();
    await relay;
    // Waits for running jobs to finish.
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all(all.map((q) => q.close()));
  }
  return { stop, queues: all };
}
