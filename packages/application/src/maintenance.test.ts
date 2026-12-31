import { SecretBox } from '@pentacrm/auth';
import { ConnectorRegistry, createHttp } from '@pentacrm/connector-sdk';
import { createTestDb, type TestDb } from '@pentacrm/database/testing';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Deps } from './context';
import { FileStore } from './files';
import { cleanUp } from './maintenance';

let t: TestDb;
let dir: string;
beforeAll(async () => {
  t = await createTestDb();
  dir = await mkdtemp(path.join(tmpdir(), 'pentacrm-clean-'));
});
afterAll(async () => {
  await t.drop();
  await rm(dir, { recursive: true, force: true });
});

test('cleaning up removes old leftovers and nothing that is in use', async () => {
  const files = new FileStore(dir);
  const deps: Deps = {
    db: t.db,
    files,
    webOrigin: 'http://localhost',
    demoMode: false,
    secrets: new SecretBox(Buffer.alloc(32, 7).toString('base64')),
    connectors: new ConnectorRegistry([]),
    oauthApps: {},
    http: createHttp(() => Promise.reject(new Error('No outside calls in tests'))),
  };
  const old = new Date(Date.now() - 100 * 86_400_000);
  const put = async (age?: Date) => {
    const key = await files.put(Buffer.from('x'));
    if (age) await utimes(path.join(dir, key.slice(0, 2), key), age, age);
    return key;
  };
  const [attached, unsent, orphan, waiting, fresh] = [
    await put(old),
    await put(old),
    await put(old),
    await put(old),
    await put(),
  ];
  const contact = await t.db.contact.create({ data: { fullName: 'Kept' } });
  const file = { fileName: 'a', contentType: 'text/plain', sizeBytes: 1, createdAt: old };
  await t.db.attachment.create({ data: { ...file, storageKey: attached, contactId: contact.id } });
  await t.db.attachment.create({ data: { ...file, storageKey: unsent } });
  await t.db.importJob.create({ data: { fileName: 'a', storageKey: waiting, mapping: {}, createdAt: old } });
  const event = { type: 'lead.created', entityType: 'lead', entityId: contact.id, createdAt: old };
  await t.db.outboxEvent.createMany({ data: [event, { ...event, publishedAt: old }] });
  const hook = { connectorKey: 'x', payload: {}, receivedAt: old };
  await t.db.webhookEvent.createMany({
    data: [
      { ...hook, externalId: '1', status: 'PROCESSED' },
      { ...hook, externalId: '2', status: 'RECEIVED' },
    ],
  });

  const day = (days: number) => new Date(Date.now() - days * 86_400_000);
  const entry = { action: 'lead.created', entityType: 'lead' };
  await t.db.auditLog.createMany({
    data: [
      { ...entry, entityId: 'expired', createdAt: day(93) },
      { ...entry, entityId: 'kept', createdAt: day(91) },
    ],
  });
  await t.db.activity.create({
    data: { type: 'note.created', summary: 'added a note', contactId: contact.id, occurredAt: old },
  });

  await cleanUp(deps);

  expect(await t.db.auditLog.findMany()).toMatchObject([{ entityId: 'kept' }]);
  expect(await t.db.activity.count()).toBe(1);
  const left = await Promise.all([attached, unsent, orphan, waiting, fresh].map(files.exists));
  expect(left).toEqual([true, false, false, true, true]);
  expect(await t.db.outboxEvent.findMany()).toMatchObject([{ publishedAt: null }]);
  expect(await t.db.webhookEvent.findMany()).toMatchObject([{ externalId: '2' }]);
  expect(await cleanUp(deps)).toBe(0);
});
