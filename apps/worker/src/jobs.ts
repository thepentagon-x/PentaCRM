import { runImport, sendReminders, type Deps } from '@pentacrm/application';
import type { Tx } from '@pentacrm/database';
import { Queue, UnrecoverableError, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { Logger } from 'pino';

export interface EventJob {
  id: string;
  type: string;
  entityId: string;
  depth: number;
  payload: unknown;
}

/** Which queue an event goes to. Events nobody handles yet are only marked as published. */
const ROUTES: Record<string, 'imports' | undefined> = { 'import.requested': 'imports' };

const RETRY = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600 },
  // Failed jobs stay for a week, so they can be looked at and retried.
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * Moves events saved with their change from the database to the queues. If the worker stops halfway,
 * the same events are added again; the event ID is the job ID, so a queue takes each one once.
 */
export async function relayEvents(
  deps: Deps,
  add: (queue: string, job: EventJob) => Promise<unknown>,
): Promise<number> {
  return deps.db.$transaction(async (tx: Tx) => {
    const events = await tx.$queryRaw<EventJob[]>`
      SELECT id, type, "entityId", depth, payload FROM "OutboxEvent"
      WHERE "publishedAt" IS NULL ORDER BY "createdAt", id LIMIT 200 FOR UPDATE SKIP LOCKED`;
    for (const event of events) {
      const queue = ROUTES[event.type];
      if (queue) await add(queue, event);
    }
    if (events.length > 0)
      await tx.outboxEvent.updateMany({
        where: { id: { in: events.map((e) => e.id) } },
        data: { publishedAt: new Date() },
      });
    return events.length;
  });
}

export async function startJobs(deps: Deps, connection: ConnectionOptions, log: Logger, prefix = 'pentacrm') {
  const imports = new Queue<EventJob>('imports', { connection, prefix, defaultJobOptions: RETRY });
  const timers = new Queue('timers', { connection, prefix });
  const queues: Record<string, Queue> = { imports };
  await timers.upsertJobScheduler('reminders', { every: 60_000 }, { opts: { removeOnComplete: 10, removeOnFail: 50 } });

  const options = { connection, prefix };
  const workers = [
    new Worker<EventJob>('imports', (job) => runImport(deps, job.data.entityId), { ...options, concurrency: 1 }),
    new Worker(
      'timers',
      async (job) => {
        if (job.name === 'reminders') return sendReminders(deps);
        throw new UnrecoverableError(`No handler for ${job.name}`);
      },
      { ...options, concurrency: 1 },
    ),
  ];
  for (const worker of workers) {
    worker.on('failed', (job: Job | undefined, error) => {
      // The kind of error only: a database message can quote the values it was given.
      log.error({ queue: worker.name, job: job?.id, attempt: job?.attemptsMade, error: error.name }, 'job failed');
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
      const moved = await relayEvents(
        deps,
        (queue, event) => queues[queue]?.add(event.type, event, { jobId: event.id }) ?? Promise.resolve(),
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

  return async function stop() {
    stopping = true;
    wake();
    await relay;
    // Waits for running jobs to finish.
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all([imports.close(), timers.close()]);
  };
}
