import type { Deps } from '@pentacrm/application';
import type { Queue } from 'bullmq';
import { Gauge, Registry, collectDefaultMetrics } from 'prom-client';

/** Counted when Prometheus asks. Names of queues and states only, nothing about people. */
export function createMetrics({ db }: Deps, queues: Queue[]): Registry {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const registers = [registry];
  new Gauge({
    name: 'pentacrm_queue_jobs',
    help: 'Jobs in each queue',
    labelNames: ['queue', 'state'],
    registers,
    async collect() {
      for (const queue of queues)
        for (const [state, count] of Object.entries(
          await queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized', 'failed'),
        ))
          this.set({ queue: queue.name, state }, count);
    },
  });
  new Gauge({
    name: 'pentacrm_outbox_oldest_seconds',
    help: 'Age of the oldest change that has not reached a queue',
    registers,
    async collect() {
      const oldest = await db.outboxEvent.findFirst({
        where: { publishedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
      this.set(oldest ? Math.max(0, Date.now() - oldest.createdAt.getTime()) / 1000 : 0);
    },
  });
  new Gauge({
    name: 'pentacrm_connections',
    help: 'Integrations in each state',
    labelNames: ['connector', 'status'],
    registers,
    async collect() {
      this.reset();
      for (const row of await db.connectorConnection.groupBy({ by: ['connectorKey', 'status'], _count: true }))
        this.set({ connector: row.connectorKey, status: row.status }, row._count);
    },
  });
  return registry;
}
