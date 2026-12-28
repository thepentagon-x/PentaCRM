import { FileStore } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createTestDb, type TestDb } from '@pentacrm/database/testing';
import { Redis } from 'ioredis';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { relayEvents, startJobs, type EventJob } from './jobs';

let t: TestDb;
let dir: string;
beforeAll(async () => {
  t = await createTestDb();
  dir = await mkdtemp(path.join(tmpdir(), 'pentacrm-worker-'));
});
afterAll(async () => {
  await t.drop();
  await rm(dir, { recursive: true, force: true });
});
const deps = () => ({
  db: t.db,
  files: new FileStore(dir),
  webOrigin: 'http://localhost',
  demoMode: true,
  secrets: new SecretBox(Buffer.alloc(32, 7).toString('base64')),
  connectors,
  http: createHttp(() => Promise.reject(new Error('No outside calls in tests'))),
});
const event = () =>
  t.db.outboxEvent.create({
    data: { type: 'import.requested', entityType: 'import', entityId: crypto.randomUUID() },
  });

test('an event is published once, even with two workers', async () => {
  const row = await event();
  const added: EventJob[] = [];
  const add = async (_queue: string, job: EventJob) => added.push(job);
  await Promise.all([relayEvents(deps(), add), relayEvents(deps(), add)]);
  await relayEvents(deps(), add);
  expect(added.map((e) => e.id)).toEqual([row.id]);
});

test('an event stays waiting when the queue is unreachable', async () => {
  const row = await event();
  await expect(relayEvents(deps(), () => Promise.reject(new Error('redis is down')))).rejects.toThrow();
  expect((await t.db.outboxEvent.findUniqueOrThrow({ where: { id: row.id } })).publishedAt).toBeNull();
});

test('a requested import runs in the background', async () => {
  const role = await t.db.role.findFirstOrThrow({ where: { key: 'manager' } });
  const user = await t.db.user.create({
    data: { name: 'M', email: 'm@example.org', status: 'ACTIVE', roleId: role.id },
  });
  const storageKey = await deps().files.put(Buffer.from('Name\nQueued Person'));
  const job = await t.db.importJob.create({
    data: { fileName: 'a.csv', storageKey, mapping: { Name: 'fullName' }, createdById: user.id },
  });
  await t.db.outboxEvent.create({ data: { type: 'import.requested', entityType: 'import', entityId: job.id } });
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390', { maxRetriesPerRequest: null });
  const prefix = `test-${crypto.randomUUID()}`;
  const { stop } = await startJobs(deps(), redis, pino({ level: 'silent' }), { prefix });
  try {
    await vi.waitFor(
      async () => expect((await t.db.importJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('COMPLETED'),
      { timeout: 10_000, interval: 100 },
    );
    expect(await t.db.lead.count({ where: { fullName: 'Queued Person' } })).toBe(1);
  } finally {
    await stop();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  }
});
