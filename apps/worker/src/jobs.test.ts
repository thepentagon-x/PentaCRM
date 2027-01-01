import { FileStore, createClaude } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createTestDb, type TestDb } from '@pentacrm/database/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { recoverLost, relayEvents, startJobs, type EventJob } from './jobs';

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
  oauthApps: {},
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

test('a job that is given up is in the audit log once, however often it fails', async () => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390', { maxRetriesPerRequest: null });
  const prefix = `test-${crypto.randomUUID()}`;
  const { stop, queues } = await startJobs(deps(), redis, pino({ level: 'silent' }), { prefix });
  try {
    const queue = queues.find((q) => q.name === 'imports');
    // Not an ID, so the database refuses it, and its message quotes the value.
    const job = { type: 'import.again', entityId: 'jane@example.org' };
    for (let i = 0; i < 2; i++) await queue?.add('import.again', job, { attempts: 1 });
    await vi.waitFor(async () => expect(await queue?.getFailedCount()).toBe(2), { timeout: 10_000, interval: 100 });
    const where = {
      action: 'error.background_job_failed',
      changes: { path: ['where'], equals: 'imports: import.again' },
    };
    await vi.waitFor(async () => expect(await t.db.auditLog.count({ where })).toBe(1));
    const { changes } = await t.db.auditLog.findFirstOrThrow({ where });
    expect(changes).toMatchObject({ message: 'Something went wrong on our side' });
    expect(JSON.stringify(changes)).not.toContain('jane');
  } finally {
    await stop();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  }
});

test('work that no queue holds any more is picked up, and nothing is done twice', async () => {
  await t.db.outboxEvent.updateMany({ data: { publishedAt: new Date() } });
  const old = new Date(Date.now() - 3_600_000);
  const hook = { connectorKey: 'x', payload: {}, receivedAt: old };
  const lost = await t.db.webhookEvent.create({ data: { ...hook, externalId: 'lost' } });
  const queued = await t.db.webhookEvent.create({ data: { ...hook, externalId: 'queued' } });
  const waiting = await t.db.webhookEvent.create({ data: { ...hook, externalId: 'waiting' } });
  await t.db.outboxEvent.create({
    data: { type: 'webhook.received', entityType: 'webhook', entityId: waiting.id },
  });
  const message = await t.db.message.create({
    data: { direction: 'OUTBOUND', status: 'QUEUED', body: 'Hi', toNumber: '+12025550100', createdAt: old },
  });
  const thread = await t.db.emailThread.create({ data: { subject: 'S', lastMessageAt: old } });
  const email = await t.db.emailMessage.create({
    data: { threadId: thread.id, direction: 'OUTBOUND', status: 'QUEUED', fromAddress: 'a@example.org', subject: 'S' },
  });

  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390', { maxRetriesPerRequest: null });
  const prefix = `test-${crypto.randomUUID()}`;
  const [outbound, imports, inbound] = ['outbound', 'imports', 'inbound'].map(
    (name) => new Queue(name, { connection: redis, prefix }),
  ) as [Queue, Queue, Queue];
  try {
    const queues = { outbound, imports, inbound } as unknown as Parameters<typeof recoverLost>[1];
    await inbound.add('webhook.received', { entityId: queued.id }, { delay: 3_600_000 });
    const soon = new Date(Date.now() + 1000);
    expect(await recoverLost(deps(), queues, soon)).toBe(3);
    // Now they are held, so asking again adds nothing.
    expect(await recoverLost(deps(), queues, soon)).toBe(0);
    expect((await inbound.getJobs(['waiting'])).map((j) => j.data.entityId)).toEqual([lost.id]);
    expect((await outbound.getJobs(['waiting'])).map((j) => [j.name, j.data.entityId])).toEqual([
      ['email.again', email.id],
    ]);
    expect(await t.db.message.findUnique({ where: { id: message.id } })).toMatchObject({ status: 'FAILED' });
  } finally {
    await Promise.all([outbound, imports, inbound].map((q) => q.obliterate({ force: true })));
    await Promise.all([outbound, imports, inbound].map((q) => q.close()));
    await redis.quit();
  }
});

test('a new lead reaches the AI queue when sorting is on', async () => {
  await t.db.workspace.updateMany({ data: { aiSortsNewLeads: true } });
  const stage = await t.db.leadStage.findFirstOrThrow({ where: { isDefault: true } });
  const lead = await t.db.lead.create({ data: { fullName: 'New', description: 'Price?', stageId: stage.id } });
  await t.db.outboxEvent.create({ data: { type: 'lead.created', entityType: 'lead', entityId: lead.id } });
  const asked = vi.fn(() => Promise.reject(new Error('No outside calls in tests')));
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390', { maxRetriesPerRequest: null });
  const claude = createClaude('sk-ant-test-key', asked);
  const { stop } = await startJobs({ ...deps(), claude }, redis, pino({ level: 'silent' }), {
    prefix: `test-${crypto.randomUUID()}`,
  });
  try {
    await vi.waitFor(() => expect(asked).toHaveBeenCalled(), 10_000);
  } finally {
    await stop();
    await redis.quit();
  }
}, 20_000);

test('a lead that is not qualified becomes a conversion by itself', async () => {
  await t.db.connectorConnection.create({
    data: { connectorKey: 'google-ads-data-manager', label: 'Google Ads', status: 'DEMO' },
  });
  const stage = await t.db.leadStage.findFirstOrThrow({ where: { category: 'NOT_QUALIFIED' } });
  const lead = await t.db.lead.create({
    data: {
      fullName: 'Spam',
      stageId: stage.id,
      notQualifiedAt: new Date(),
      dealValue: 900,
      adUserDataConsent: 'GRANTED',
    },
  });
  await t.db.outboxEvent.create({ data: { type: 'lead.not_qualified', entityType: 'lead', entityId: lead.id } });
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390', { maxRetriesPerRequest: null });
  const { stop } = await startJobs(deps(), redis, pino({ level: 'silent' }), { prefix: `test-${crypto.randomUUID()}` });
  try {
    await vi.waitFor(async () => {
      const row = await t.db.conversionEvent.findFirstOrThrow({ where: { leadId: lead.id } });
      expect(row).toMatchObject({ milestone: 'NOT_QUALIFIED', conversionActionId: 'demo-not-qualified' });
      expect(row.value?.toNumber()).toBe(0);
    }, 10_000);
  } finally {
    await stop();
    await redis.quit();
  }
}, 20_000);
