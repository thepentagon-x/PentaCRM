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

test('an edit is logged with what really changed, and with values only where they are not personal', async () => {
  const lead = (await admin('POST', '/leads', { fullName: 'Olga Prior', phone: '+12025550111', dealValue: 500 })).body;
  const edit = (body: object) => admin('PATCH', `/leads/${lead.id}`, body);
  expect((await edit({ fullName: 'Olga Prior', phone: '+12025550122', dealValue: 750.5 })).status).toBe(200);
  expect((await edit({ expectedCloseDate: '2027-02-01', description: 'Knows Olga' })).status).toBe(200);
  // The same again changes nothing.
  expect((await edit({ expectedCloseDate: '2027-02-01', dealValue: 750.5 })).status).toBe(200);
  expect(await entries('lead.updated')).toEqual([
    {
      entityId: lead.id,
      changes: { fields: ['phone', 'dealValue'], values: { dealValue: { from: 500, to: 750.5 } } },
    },
    {
      entityId: lead.id,
      changes: {
        fields: ['expectedCloseDate', 'description'],
        values: { expectedCloseDate: { from: null, to: '2027-02-01' } },
      },
    },
  ]);

  const task = (await admin('POST', '/tasks', { title: 'Call Olga', priority: 'LOW' })).body;
  await admin('PATCH', `/tasks/${task.id}`, { title: 'Call Olga', priority: 'HIGH' });
  expect(await entries('task.updated')).toEqual([
    { entityId: task.id, changes: { fields: ['priority'], values: { priority: { from: 'LOW', to: 'HIGH' } } } },
  ]);
  const deal = (await admin('POST', '/deals', { name: 'Olga deal', value: 10 })).body;
  await admin('PATCH', `/deals/${deal.id}`, { name: 'Olga big deal', value: 20 });
  expect(await entries('deal.updated')).toEqual([
    { entityId: deal.id, changes: { fields: ['name', 'value'], values: { value: { from: 10, to: 20 } } } },
  ]);
  const contact = (await admin('POST', '/contacts', { fullName: 'Olga Prior' })).body;
  await admin('PATCH', `/contacts/${contact.id}`, { email: 'olga@example.org', jobTitle: 'Buyer' });
  expect(await entries('contact.updated')).toEqual([
    { entityId: contact.id, changes: { fields: ['email', 'jobTitle'] } },
  ]);
  expect(JSON.stringify(await api.db.auditLog.findMany())).not.toMatch(/olga|202555/i);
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

test('someone who may not see every record sees which fields changed, but nothing about the records', async () => {
  const lead = (await admin('POST', '/leads', { fullName: 'Hidden Lead', dealValue: 100 })).body;
  const deal = (await admin('POST', '/deals', { name: 'Hidden Deal', value: 100 })).body;
  const ownerId = await api.userId('lena');
  await admin('PATCH', `/leads/${lead.id}`, { dealValue: 200, ownerId });
  await admin('PATCH', `/deals/${deal.id}`, { value: 200, ownerId });
  const stage = await api.db.leadStage.findFirstOrThrow({ where: { name: 'Contacted' } });
  expect((await admin('POST', `/leads/${lead.id}/stage`, { stageId: stage.id })).status).toBe(200);
  await api.db.auditLog.create({
    data: { action: 'lead.ai_sorted', entityType: 'lead', entityId: lead.id, changes: { label: 'HOT', via: 'AI' } },
  });
  const role = await admin('POST', '/roles', { name: 'Auditor', permissions: ['audit.view'] });
  await admin('PATCH', `/users/${await api.userId('tom')}`, { roleId: role.body.id });

  const seenBy = async (who: Client, type: string, id: string) => {
    const { body } = await who('GET', `/audit?entityType=${type}`);
    const rows = body.data as { entityId: string; action: string; changes: object }[];
    return Object.fromEntries(rows.filter((a) => a.entityId === id).map((a) => [a.action, a.changes]));
  };
  const tom = await api.as('tom');
  expect(await seenBy(tom, 'lead', lead.id)).toEqual({
    'lead.created': {},
    'lead.updated': { fields: ['dealValue'] },
    'lead.assigned': {},
    'lead.stage_changed': {},
    'lead.ai_sorted': { via: 'AI' },
  });
  expect(await seenBy(tom, 'deal', deal.id)).toEqual({
    'deal.created': {},
    'deal.updated': { fields: ['value'] },
    'deal.assigned': {},
  });
  expect(await seenBy(admin, 'lead', lead.id)).toMatchObject({
    'lead.updated': { values: { dealValue: { from: 100, to: 200 } } },
    'lead.assigned': { to: ownerId },
    'lead.stage_changed': { from: 'New', to: 'Contacted' },
    'lead.ai_sorted': { label: 'HOT' },
  });
});
