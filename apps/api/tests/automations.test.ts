import {
  dueExecutions,
  runExecution,
  sendReports,
  startAutomations,
  startScheduled,
  type PostPublic,
} from '@pentacrm/application';
import { ProviderError } from '@pentacrm/connector-sdk';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let manager: Client;
let priya: Client;
beforeAll(async () => {
  api = await startApi();
  [admin, manager, priya] = await Promise.all([api.as('admin'), api.as('manager'), api.as('priya')]);
});
afterAll(() => api.stop());
beforeEach(async () => {
  await api.db.automation.deleteMany();
  await api.db.outboxEvent.updateMany({ data: { publishedAt: new Date() } });
});

const ALL = { match: 'all', conditions: [] };
const where = (field: string, operator: string, value?: unknown) => ({
  match: 'all',
  conditions: [{ field, operator, value }],
});
const make = async (steps: object[], over: object = {}) => {
  const { status, body } = await manager('POST', '/automations', {
    name: 'Test',
    trigger: 'lead.created',
    conditions: ALL,
    isEnabled: true,
    steps,
    ...over,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body.id as string;
};
/** What the worker does with waiting events, until none are left. */
const work = async (post?: PostPublic) => {
  for (let round = 0; round < 20; round++) {
    const events = await api.db.outboxEvent.findMany({ where: { publishedAt: null }, orderBy: { createdAt: 'asc' } });
    if (events.length === 0) return;
    await api.db.outboxEvent.updateMany({
      where: { id: { in: events.map((e) => e.id) } },
      data: { publishedAt: new Date() },
    });
    for (const e of events) await startAutomations(api.deps, e, post);
  }
  throw new Error('Events never stop');
};
const newLead = async (over: object = {}) => {
  const { body, status } = await admin('POST', '/leads', {
    fullName: 'Ada Auto',
    email: `${crypto.randomUUID()}@example.org`,
    ownerId: await api.userId('priya'),
    ...over,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body.id as string;
};
const runs = async (id: string) => (await manager('GET', `/automations/${id}/executions`)).body.data;
const lead = (id: string) => api.db.lead.findUniqueOrThrow({ where: { id }, include: { tasks: true } });

test('a new lead goes through conditions, branches and every kind of step', async () => {
  const next = await api.db.leadStage.findFirstOrThrow({
    where: { position: { gt: 0 }, isActive: true },
    orderBy: { position: 'asc' },
  });
  const id = await make(
    [
      { type: 'update_field', field: 'jobTitle', value: 'Buyer at {{lead.company}}{{constructor.name}}' },
      { type: 'update_field', field: 'followUpAt', value: 2 },
      {
        type: 'if',
        conditions: where('dealValue', 'greater_than', 1000),
        then: [{ type: 'create_task', title: 'Call {{lead.fullName}}', dueInHours: 1 }],
        else: [{ type: 'create_activity', summary: 'was too small' }],
      },
      { type: 'send_notification', to: 'managers', title: 'Big: {{lead.fullName}}' },
      { type: 'send_email', subject: 'Hello', body: 'From {{owner.name}}' },
      { type: 'change_stage', stageId: next.id },
      { type: 'start_conversion', milestone: 'CLOSED_WON' },
    ],
    { conditions: where('company', 'contains', 'acme') },
  );
  await priya('PATCH', '/auth/me', { automatedEmail: true });
  const big = await newLead({ company: 'ACME', dealValue: 5000 });
  const other = await newLead({ company: 'Other' });
  await work();
  const [run, ...more] = await runs(id);
  expect(more).toEqual([]);
  expect(run).toMatchObject({ status: 'SUCCEEDED', error: null, record: { id: big, name: 'Ada Auto' } });
  expect(run.log.map((l: { step: string; outcome: string }) => `${l.step}:${l.outcome}`)).toEqual([
    'update_field:done',
    'update_field:done',
    'if:done',
    'create_task:done',
    'send_notification:done',
    'send_email:done',
    'change_stage:done',
    'start_conversion:skipped',
  ]);
  const after = await lead(big);
  expect(after).toMatchObject({ jobTitle: 'Buyer at ACME', stageId: next.id });
  expect(after.followUpAt?.getTime()).toBeGreaterThan(Date.now() + 47 * 3_600_000);
  expect(after.tasks).toMatchObject([{ title: 'Call Ada Auto', assigneeId: await api.userId('priya') }]);
  expect((await lead(other)).jobTitle).toBeNull();
  const mail = await api.db.emailMessage.findFirstOrThrow({ where: { thread: { leadId: big } } });
  expect(mail).toMatchObject({ status: 'QUEUED', to: [expect.stringContaining('@example.org')] });
  expect(mail.bodyText).toMatch(/^From Priya/);
  // The history names the automation, not the person whose mailbox was used.
  const { body } = await priya('GET', `/activities?leadId=${big}&pageSize=50`);
  expect(body.data.find((a: { type: string }) => a.type === 'lead.stage_changed')).toMatchObject({
    actor: null,
    data: { via: 'Test' },
  });
  expect(await api.db.auditLog.findFirst({ where: { action: 'email.queued', entityId: mail.id } })).toMatchObject({
    changes: { via: 'Test' },
  });
});

test('email is sent only from a mailbox whose owner agreed, and once a day to each lead', async () => {
  const id = await make([{ type: 'send_email', subject: 'Hello', body: 'Hi' }], { trigger: 'lead.updated' });
  const leadId = await newLead();
  const change = async (company: string) => {
    await admin('PATCH', `/leads/${leadId}`, { company });
    await work();
    return (await runs(id))[0];
  };
  await priya('PATCH', '/auth/me', { automatedEmail: false });
  expect((await change('A')).error).toMatch(/has not allowed/);
  expect((await priya('PATCH', '/auth/me', { automatedEmail: true })).body.automatedEmail).toBe(true);
  expect((await change('B')).log[0].outcome).toBe('done');
  expect((await change('C')).log[0]).toMatchObject({ outcome: 'skipped', detail: expect.stringMatching(/24 hours/) });
  expect(await api.db.emailMessage.findMany({ where: { thread: { leadId } } })).toMatchObject([{ isAutomated: true }]);
});

test('leads leave through a webhook only while its author may export them', async () => {
  const id = await make([{ type: 'call_webhook', url: 'https://hooks.example.com/' }]);
  const { roleId } = await api.db.user.findUniqueOrThrow({ where: { id: await api.userId('priya') } });
  const author = await api.db.user.findUniqueOrThrow({ where: { id: await api.userId('manager') } });
  let sent = 0;
  await api.db.user.update({ where: { id: author.id }, data: { roleId } });
  try {
    await newLead();
    await work(async () => ++sent && 200);
  } finally {
    await api.db.user.update({ where: { id: author.id }, data: { roleId: author.roleId } });
  }
  const [run] = await runs(id);
  expect([sent, run.status]).toEqual([0, 'FAILED']);

  // Trying again by hand needs the same permission, whatever the steps of the automation are today.
  const role = await api.db.role.findUniqueOrThrow({ where: { id: author.roleId } });
  const retry = () => manager('POST', `/automations/${id}/executions/${run.id}/retry`);
  await api.db.automation.update({ where: { id }, data: { steps: [] } });
  const permissions = role.permissions.filter((p) => p !== 'records.export');
  await api.db.role.update({ where: { id: role.id }, data: { permissions } });
  try {
    expect((await retry()).status).toBe(403);
  } finally {
    await api.db.role.update({ where: { id: role.id }, data: { permissions: role.permissions } });
  }
  expect((await retry()).status).toBe(204);

  // Whoever answers for a waiting run stays the same when someone else saves the automation later.
  await api.db.automationExecution.update({
    where: { id: run.id },
    data: { authorizedById: await api.userId('priya') },
  });
  await runExecution(api.deps, run.id, async () => ++sent && 200);
  expect([sent, (await runs(id))[0].status]).toEqual([0, 'FAILED']);
  expect((await retry()).status).toBe(204);
  await runExecution(api.deps, run.id, async () => {
    expect(await api.db.auditLog.count({ where: { action: 'automation.lead_sent' } })).toBe(1);
    return ++sent && 200;
  });
  expect([sent, (await runs(id))[0].status]).toEqual([1, 'SUCCEEDED']);
});

test('the same event, twice and at the same time, runs once', async () => {
  const id = await make([{ type: 'create_task', title: 'Once' }]);
  const leadId = await newLead();
  const event = await api.db.outboxEvent.findFirstOrThrow({ where: { type: 'lead.created', entityId: leadId } });
  await Promise.all([startAutomations(api.deps, event), startAutomations(api.deps, event)]);
  await startAutomations(api.deps, event);
  expect((await lead(leadId)).tasks).toHaveLength(1);
  expect(await runs(id)).toHaveLength(1);
});

test('people take turns, also for leads that arrive together', async () => {
  const userIds = [await api.userId('priya'), await api.userId('tom'), await api.userId('lena')];
  await make([{ type: 'assign_lead', mode: 'round_robin', userIds }]);
  const ids = await Promise.all([1, 2, 3].map(() => newLead({ ownerId: null })));
  const events = await api.db.outboxEvent.findMany({ where: { type: 'lead.created', entityId: { in: ids } } });
  await Promise.all(events.map((e) => startAutomations(api.deps, e)));
  const owners = await Promise.all(ids.map(async (id) => (await lead(id)).ownerId));
  expect(new Set(owners)).toEqual(new Set(userIds));
});

test('a wait ends later, unless the automation was turned off or the lead archived', async () => {
  const id = await make([
    { type: 'delay', minutes: 60 },
    { type: 'create_task', title: 'Later' },
  ]);
  const [a, b] = [await newLead(), await newLead()];
  await work();
  expect(await dueExecutions(api.deps)).toEqual([]);
  expect((await runs(id)).map((r: { status: string }) => r.status)).toEqual(['WAITING', 'WAITING']);
  const wake = () =>
    api.db.automationExecution.updateMany({ where: { status: 'WAITING' }, data: { resumeAt: new Date(0) } });
  await admin('POST', `/leads/${b}/archive`);
  await wake();
  for (const run of await dueExecutions(api.deps)) await runExecution(api.deps, run);
  expect((await lead(a)).tasks).toHaveLength(1);
  expect((await lead(b)).tasks).toHaveLength(0);

  const c = await newLead();
  await work();
  expect((await manager('PATCH', `/automations/${id}`, { isEnabled: false })).status).toBe(204);
  await wake();
  for (const run of await dueExecutions(api.deps)) await runExecution(api.deps, run);
  expect((await runs(id))[0]).toMatchObject({ status: 'SKIPPED', error: 'The automation was turned off' });
  expect((await lead(c)).tasks).toHaveLength(0);
});

test('a webhook is repeated after an outage, and a refusal can be retried by hand', async () => {
  const id = await make([
    { type: 'create_task', title: 'Before' },
    { type: 'call_webhook', url: 'https://hooks.example.com/crm?key=secret' },
    { type: 'create_activity', summary: 'was sent out' },
  ]);
  const leadId = await newLead();
  const sent: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  let answer: () => number = () => {
    throw new ProviderError('temporary', 'hooks.example.com could not be reached');
  };
  const post: PostPublic = async (url, body, headers) => {
    sent.push({ url, body, headers });
    return answer();
  };
  await work(post);
  expect((await runs(id))[0]).toMatchObject({ status: 'WAITING' });
  const again = async () => {
    await api.db.automationExecution.updateMany({ where: { status: 'WAITING' }, data: { resumeAt: new Date(0) } });
    for (const run of await dueExecutions(api.deps)) await runExecution(api.deps, run, post);
  };
  answer = () => {
    throw new ProviderError('rejected', 'hooks.example.com answered with status 403', { status: 403 });
  };
  await again();
  const [failed] = await runs(id);
  expect(failed).toMatchObject({ status: 'FAILED', error: 'hooks.example.com answered with status 403' });
  expect(JSON.stringify(failed)).not.toContain('secret');
  expect((await manager('GET', `/automations/${id}`)).body).toMatchObject({ runCount: 1, failureCount: 1 });

  answer = () => 200;
  expect((await priya('POST', `/automations/${id}/executions/${failed.id}/retry`)).status).toBe(403);
  expect((await manager('POST', `/automations/${id}/executions/${failed.id}/retry`)).status).toBe(204);
  await again();
  expect((await runs(id))[0]).toMatchObject({ status: 'SUCCEEDED' });
  expect((await lead(leadId)).tasks).toHaveLength(1);
  expect(sent).toHaveLength(3);
  expect(new Set(sent.map((s) => s.headers['x-pentacrm-delivery'])).size).toBe(1);
  expect(sent[2]?.body).toMatchObject({ trigger: 'lead.created', lead: { id: leadId, fullName: 'Ada Auto' } });
  expect(await api.db.webhookDelivery.findMany({ where: { executionId: failed.id } })).toMatchObject([
    { status: 'delivered', attempts: 3, responseStatus: 200 },
  ]);
});

test('a step that breaks a rule fails with the reason, and changes nothing', async () => {
  const lost = await api.db.leadStage.findFirstOrThrow({ where: { category: 'LOST' } });
  const id = await make([{ type: 'change_stage', stageId: lost.id }]);
  const leadId = await newLead();
  const { stageId } = await lead(leadId);
  await work();
  const [run] = await runs(id);
  expect(run.status).toBe('FAILED');
  expect(run.error).toMatch(/reason/i);
  expect((await lead(leadId)).stageId).toBe(stageId);
});

test('automations that set off each other are stopped', async () => {
  const id = await make([{ type: 'update_field', field: 'followUpAt', value: 1 }], { trigger: 'lead.updated' });
  const leadId = await newLead();
  await admin('PATCH', `/leads/${leadId}`, { company: 'Start' });
  await work();
  const list = await runs(id);
  expect(list).toHaveLength(6);
  expect(list[0]).toMatchObject({ status: 'SKIPPED', error: expect.stringMatching(/setting off each other/) });
});

test('tasks, emails and messages reach the automations of their lead', async () => {
  const id = await make([{ type: 'create_activity', summary: 'noticed' }], { trigger: 'task.created' });
  const leadId = await newLead();
  await admin('POST', '/tasks', { title: 'With lead', leadId });
  await admin('POST', '/tasks', { title: 'Without lead' });
  await work();
  expect((await runs(id)).map((r: { record: { id: string } }) => r.record.id)).toEqual([leadId]);
});

test('a schedule runs once for each matching lead', async () => {
  const mark = crypto.randomUUID();
  const id = await make([{ type: 'create_task', title: 'Weekly' }], {
    trigger: 'schedule',
    schedule: '0 9 * * 1',
    conditions: where('company', 'equals', mark),
  });
  const ids = [await newLead({ company: mark }), await newLead({ company: mark })];
  const row = () => api.db.automation.findUniqueOrThrow({ where: { id } });
  const { nextRunAt } = await row();
  expect(nextRunAt?.getUTCDay()).toBe(1);
  expect(await startScheduled(api.deps)).toBe(0);
  const later = new Date((nextRunAt?.getTime() ?? 0) + 1000);
  await Promise.all([startScheduled(api.deps, later), startScheduled(api.deps, later)]);
  for (const run of await dueExecutions(api.deps, later)) {
    await api.db.automationExecution.update({ where: { id: run }, data: { resumeAt: new Date(0) } });
    await runExecution(api.deps, run);
  }
  for (const leadId of ids) expect((await lead(leadId)).tasks).toHaveLength(1);
});

test('an automation is checked when it is saved, and only by those who may', async () => {
  const save = (steps: object[], over: object = {}, client = manager) =>
    client('POST', '/automations', { name: 'X', trigger: 'lead.created', steps, ...over });
  const note = [{ type: 'create_activity', summary: 'x' }];
  for (const [steps, over] of [
    [[], {}],
    [[{ type: 'call_webhook', url: 'https://127.0.0.1/admin' }], {}],
    [[{ type: 'call_webhook', url: 'http://example.com/' }], {}],
    [[{ type: 'change_stage', stageId: crypto.randomUUID() }], {}],
    [[{ type: 'assign_lead', mode: 'user', userIds: [crypto.randomUUID()] }], {}],
    [[{ type: 'update_field', field: 'dealValue', value: 'lots' }], {}],
    [[{ type: 'update_field', field: 'ownerId', value: 'x' }], {}],
    [[{ type: 'run_code', code: '1' }], {}],
    [note, { trigger: 'schedule', schedule: '* * * * *' }],
    [note, { trigger: 'schedule', schedule: 'often' }],
    [note, { conditions: where('passwordHash', 'equals', 'x') }],
  ] as [object[], object][])
    expect((await save(steps, over)).status, JSON.stringify([steps, over])).toBe(400);
  expect((await save(note, {}, priya)).status).toBe(403);
  expect((await priya('GET', '/automations')).status).toBe(403);

  // Building automations alone does not open every lead.
  const role = await admin('POST', '/roles', { name: 'Builder', permissions: ['automations.manage', 'records.write'] });
  expect(role.status, JSON.stringify(role.body)).toBe(201);
  const before = await api.db.user.findUniqueOrThrow({ where: { id: await api.userId('marcus') } });
  await api.db.user.update({ where: { id: before.id }, data: { roleId: role.body.id } });
  expect((await save(note, {}, await api.as('marcus'))).status).toBe(403);
  await api.db.user.update({ where: { id: before.id }, data: { roleId: before.roleId } });

  const id = await make(note);
  const { body: saved } = await manager('PUT', `/automations/${id}`, {
    name: 'New name',
    trigger: 'lead.assigned',
    steps: note,
  });
  expect(saved).toMatchObject({ name: 'New name', trigger: 'lead.assigned', isEnabled: false });
  expect((await manager('DELETE', `/automations/${id}`)).status).toBe(204);
  expect((await manager('GET', `/automations/${id}`)).status).toBe(404);
});

test('a scheduled report is counted with the access its reader has now', async () => {
  expect((await priya('PUT', '/report-schedules/team', { frequency: 'WEEKLY' })).status).toBe(403);
  for (const client of [priya, manager])
    expect((await client('PUT', '/report-schedules/sources', { frequency: 'MONTHLY' })).status).toBe(204);
  await manager('PUT', '/report-schedules/team', { frequency: 'DAILY' });
  expect((await priya('GET', '/report-schedules')).body.data).toEqual([{ report: 'sources', frequency: 'MONTHLY' }]);
  expect(await sendReports(api.deps)).toBe(0);
  await api.db.reportSchedule.updateMany({ data: { nextRunAt: new Date('2026-12-01T08:00:00Z') } });
  // The manager loses the team report before it is sent.
  const manager_ = await api.db.user.findUniqueOrThrow({ where: { id: await api.userId('manager') } });
  const { roleId } = await api.db.user.findUniqueOrThrow({ where: { id: await api.userId('priya') } });
  await api.db.user.update({ where: { id: manager_.id }, data: { roleId } });
  await Promise.all([sendReports(api.deps), sendReports(api.deps)]);
  await api.db.user.update({ where: { id: manager_.id }, data: { roleId: manager_.roleId } });
  const told = await api.db.notification.findMany({ where: { type: 'report.ready' } });
  expect(told).toHaveLength(2);
  const mine = told.find((n) => n.userId !== manager_.id);
  expect(mine).toMatchObject({
    title: 'Your monthly report is ready: Leads by source',
    link: '/reports?report=sources&range=custom&from=2026-11-01&to=2026-11-30',
  });
  const shown = (await priya('GET', '/reports/sources?range=custom&from=2026-11-01&to=2026-11-30')).body;
  const total = shown.rows.reduce((sum: number, r: { leads: number }) => sum + r.leads, 0);
  expect(mine?.body).toBe(`Leads: ${total}. 2026-11-01 to 2026-11-30`);
  expect((await api.db.reportSchedule.findFirstOrThrow()).nextRunAt.getTime()).toBeGreaterThan(Date.now());
});

test('the Google Ads report tells captured, qualified, won, uploaded, processed and failed apart', async () => {
  const query = 'range=custom&from=2025-01-01&to=2030-01-01';
  const { body } = await admin('GET', `/reports/conversions?${query}`);
  const sum = (key: string) => body.rows.reduce((n: number, r: Record<string, number>) => n + (r[key] ?? 0), 0);
  const visible = { archivedAt: null };
  const google = { ...visible, OR: [{ adPlatform: 'google_ads' }, { conversions: { some: {} } }] };
  expect(sum('leads')).toBe(await api.db.lead.count({ where: google }));
  expect(sum('qualified')).toBe(await api.db.lead.count({ where: { ...google, qualifiedAt: { not: null } } }));
  expect(sum('succeeded')).toBe(await api.db.conversionEvent.count({ where: { status: 'SUCCEEDED', lead: visible } }));
  expect(sum('succeeded')).toBeGreaterThan(0);
  const file = await admin('GET', `/reports/conversions/export?format=xlsx&${query}`);
  expect([file.status, file.res.rawPayload.subarray(0, 2).toString()]).toEqual([200, 'PK']);
});
