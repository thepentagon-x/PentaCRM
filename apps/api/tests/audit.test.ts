import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
beforeAll(async () => {
  api = await startApi();
  admin = await api.as('admin');
});
afterAll(() => api.stop());
const entries = async (action: string) =>
  (await api.db.auditLog.findMany({ where: { action }, orderBy: { id: 'asc' } })).map(({ entityId, changes }) => ({
    entityId,
    changes,
  }));

test('notes, comments, calls, files and views are logged without what they say', async () => {
  const { id: leadId } = await api.db.lead.findFirstOrThrow({ where: { archivedAt: null } });
  const add = async (url: string, body: object) => (await admin('POST', url, body)).body.id as string;
  const note = await add('/notes', { leadId, body: 'Secret words' });
  await admin('PATCH', `/notes/${note}`, { body: 'Other secret words' });
  await admin('DELETE', `/notes/${note}`);
  const comment = await add('/comments', { leadId, body: 'Secret words', mentionIds: [] });
  await admin('DELETE', `/comments/${comment}`);
  const call = await add('/calls', { leadId, direction: 'OUTBOUND', status: 'COMPLETED', summary: 'Secret words' });
  const view = await add('/views', { recordType: 'LEAD', name: 'Secret words', layout: 'list', config: {} });
  await admin('DELETE', `/views/${view}`);

  expect(await entries('note.created')).toEqual([{ entityId: note, changes: {} }]);
  expect(await entries('note.updated')).toEqual([{ entityId: note, changes: { fields: ['body'] } }]);
  expect(await entries('note.deleted')).toEqual([{ entityId: note, changes: {} }]);
  expect(await entries('comment.created')).toEqual([{ entityId: comment, changes: {} }]);
  expect(await entries('comment.deleted')).toEqual([{ entityId: comment, changes: {} }]);
  expect(await entries('call.logged')).toEqual([{ entityId: call, changes: {} }]);
  expect(await entries('view.created')).toEqual([{ entityId: view, changes: {} }]);
  expect(await entries('view.deleted')).toEqual([{ entityId: view, changes: {} }]);
  expect(JSON.stringify(await api.db.auditLog.findMany())).not.toContain('ecret words');
});

test('errors are logged with who and where, and never with what the error quotes', async () => {
  const failing = vi
    .spyOn(api.deps.db.savedView, 'findMany')
    .mockRejectedValueOnce(new TypeError('failed for jane@example.org'));
  const { status, body } = await admin('GET', '/views?recordType=LEAD');
  failing.mockRestore();
  expect(status).toBe(500);
  await vi.waitFor(async () => expect(await entries('error.request_failed')).toHaveLength(1));
  const row = await api.db.auditLog.findFirstOrThrow({ where: { action: 'error.request_failed' } });
  expect(row).toMatchObject({
    actorId: await api.userId('admin'),
    entityType: 'error',
    requestId: body.error.requestId,
    changes: { message: 'Something went wrong on our side', where: 'GET /api/v1/views', name: 'TypeError' },
  });
  expect(JSON.stringify(row)).not.toContain('jane');
});

test('a refused request is logged for people who are signed in, and form mistakes are not', async () => {
  const before = await api.db.auditLog.count({ where: { entityType: 'error' } });
  const priya = await api.as('priya');
  expect((await priya('GET', '/audit')).status).toBe(403);
  expect((await priya('POST', '/leads', {})).status).toBe(400);
  expect((await api.send({ method: 'POST', url: '/api/v1/leads', headers: { 'x-pentacrm': '0' } })).status).toBe(403);
  await vi.waitFor(async () =>
    expect(await api.db.auditLog.count({ where: { entityType: 'error' } })).toBeGreaterThan(before),
  );
  // Long enough for a second entry to arrive, if there were one.
  await new Promise((resolve) => setTimeout(resolve, 200));
  const { body } = await admin('GET', '/audit?entityType=error');
  expect(body.total).toBe(before + 1);
  expect(body.data[0]).toMatchObject({ actor: { name: 'Priya Nair' }, changes: { where: 'GET /api/v1/audit' } });
});
