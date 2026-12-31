import { afterAll, beforeAll, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let manager: Client;
let priya: Client;
let tom: Client;
let stages: { id: string; name: string }[];
beforeAll(async () => {
  api = await startApi();
  [admin, manager, priya, tom] = await Promise.all([
    api.as('admin'),
    api.as('manager'),
    api.as('priya'),
    api.as('tom'),
  ]);
  stages = (await admin('GET', '/lead-stages')).body.data;
});
afterAll(() => api.stop());
const stage = (name: string) => stages.find((s) => s.name === name)?.id;
const filter = (field: string, operator: string, value: unknown) =>
  `filter=${encodeURIComponent(JSON.stringify({ match: 'all', conditions: [{ field, operator, value }] }))}`;
let n = 0;
const newLead = async (client: Client, more: object = {}) => {
  n += 1;
  const { status, body } = await client('POST', '/leads', {
    fullName: `Test Person ${n}`,
    email: `test${n}@example.org`,
    ...more,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body;
};

test('every list and record answers with its contract, for every role', async () => {
  const lead = await api.db.lead
    .findFirstOrThrow({ where: { convertedAt: { not: null }, owner: { name: 'Priya Nair' } } })
    .catch(() => api.db.lead.findFirstOrThrow({ where: { owner: { name: 'Priya Nair' } } }));
  const paths = [
    '/lookups',
    '/search?q=an',
    '/notifications',
    '/activities',
    `/activities?leadId=${lead.id}`,
    '/leads',
    '/leads/board',
    `/leads/${lead.id}`,
    `/leads/${lead.id}/activities`,
    '/duplicates',
    '/deals',
    '/deals/board',
    '/contacts',
    '/organizations',
    '/tasks',
    '/tasks?scope=team',
    '/tasks?scope=overdue',
    '/views',
    `/notes?leadId=${lead.id}`,
    `/comments?leadId=${lead.id}`,
    `/calls?leadId=${lead.id}`,
    `/attachments?leadId=${lead.id}`,
    '/teams',
    '/lead-stages',
    '/deal-stages',
    '/custom-fields',
    '/sources',
  ];
  for (const client of [admin, manager, priya])
    for (const path of paths) {
      const { status, body } = await client('GET', path);
      expect(status, `${path}: ${JSON.stringify(body?.error)}`).toBe(200);
    }
  for (const path of ['/users', '/roles', '/settings', '/audit', '/campaigns'])
    expect((await admin('GET', path)).status, path).toBe(200);
  for (const [list, model] of [
    ['/deals', 'deal'],
    ['/contacts', 'contact'],
    ['/organizations', 'organization'],
    ['/tasks', 'task'],
  ]) {
    const { body } = await admin('GET', `${list}?pageSize=3${model === 'task' ? '&scope=team' : ''}`);
    expect(body.data.length, list).toBeGreaterThan(0);
    for (const row of body.data) expect((await admin('GET', `${list}/${row.id}`)).status).toBe(200);
  }
});

test('the API describes itself', async () => {
  const { body } = await api.send({ method: 'GET', url: '/api/docs/json', headers: { cookie: admin.cookie } });
  expect(Object.keys(body.paths).length).toBeGreaterThan(50);
  expect(body.paths['/api/v1/leads'].post.requestBody).toBeTruthy();
});

test('sales see and change only their own leads, everywhere', async () => {
  const mine = await newLead(tom, { fullName: 'Zebediah Quill' });
  expect(mine.owner.name).toBe('Tom Becker');
  const url = `/leads/${mine.id}`;
  expect((await priya('GET', url)).status).toBe(404);
  expect((await priya('PATCH', url, { company: 'Mine now' })).status).toBe(404);
  expect((await priya('POST', `${url}/stage`, { stageId: stage('Contacted') })).status).toBe(404);
  expect((await priya('POST', `${url}/convert`, { dealName: 'X' })).status).toBe(404);
  expect((await priya('POST', `${url}/tasks`, { title: 'X' })).status).toBe(404);
  expect((await priya('GET', `${url}/activities`)).status).toBe(404);
  for (const kind of ['notes', 'comments', 'calls', 'attachments', 'activities'])
    expect((await priya('GET', `/${kind}?leadId=${mine.id}`)).status, kind).toBe(404);
  expect((await priya('POST', '/notes', { leadId: mine.id, body: 'Hi' })).status).toBe(404);
  expect((await priya('GET', '/leads?search=Zebediah')).body.data).toEqual([]);
  expect((await priya('GET', '/search?q=Zebediah')).body.data).toEqual([]);
  expect((await manager('GET', '/leads?search=Zebediah')).body.data).toHaveLength(1);
  const bulk = await priya('POST', '/leads/bulk', { action: 'archive', ids: [mine.id] });
  expect(bulk.body?.updated ?? 0).toBe(0);
  expect((await tom('GET', url)).body.archivedAt).toBeNull();
  const seen = (await priya('GET', '/leads?pageSize=100')).body.data as { owner: { name: string } }[];
  expect(new Set(seen.map((l) => l.owner.name))).toEqual(new Set(['Priya Nair']));
});

test('sales cannot assign, archive or delete; managers cannot delete', async () => {
  const lead = await newLead(tom);
  const priyaId = await api.userId('priya');
  expect((await tom('PATCH', `/leads/${lead.id}`, { ownerId: priyaId })).status).toBe(403);
  expect((await tom('POST', `/leads/${lead.id}/archive`)).status).toBe(403);
  expect((await tom('DELETE', `/leads/${lead.id}`)).status).toBe(403);
  expect((await manager('DELETE', `/leads/${lead.id}`)).status).toBe(403);
  expect((await manager('PATCH', `/leads/${lead.id}`, { ownerId: priyaId })).body.owner.name).toBe('Priya Nair');
  expect(await api.db.leadAssignment.count({ where: { leadId: lead.id } })).toBeGreaterThan(0);
  expect((await tom('GET', `/leads/${lead.id}`)).status).toBe(404);
  expect((await manager('POST', `/leads/${lead.id}/archive`)).status).toBe(204);
  expect((await manager('POST', `/leads/${lead.id}/restore`)).status).toBe(204);
  expect((await admin('DELETE', `/leads/${lead.id}`)).status).toBe(204);
  expect((await admin('GET', `/leads/${lead.id}`)).status).toBe(404);
});

test('a matching email or phone is reported before a second lead is made', async () => {
  const first = await newLead(tom, { fullName: 'Dora First', email: 'dora@example.org', phone: '(212) 555-0188' });
  const second = await priya('POST', '/leads', {
    fullName: 'Dora Again',
    email: ' DORA@Example.org',
    phone: '+12125550188',
  });
  expect(second.status).toBe(409);
  expect(second.body.error.code).toBe('DUPLICATE');
  const [candidate] = second.body.error.details.candidates;
  expect(candidate.reasons.sort()).toEqual(['email', 'phone']);
  // Priya may not open Tom's lead, so its ID stays hidden.
  expect(candidate.id).toBeNull();
  const kept = await priya('POST', '/leads', {
    fullName: 'Dora Again',
    email: 'dora@example.org',
    allowDuplicate: true,
  });
  expect(kept.status).toBe(201);
  expect(await api.db.lead.count({ where: { id: { in: [first.id, kept.body.id] } } })).toBe(2);
});

test('moving a lead records history and events, and milestones happen once', async () => {
  const lead = await newLead(priya);
  const move = (name: string, more: object = {}) =>
    priya('POST', `/leads/${lead.id}/stage`, { stageId: stage(name), ...more });
  expect((await move('Qualified')).body.stage.name).toBe('Qualified');
  expect((await move('New')).status).toBe(200);
  expect((await move('Qualified')).status).toBe(200);
  const missing = await move('Closed Won');
  expect(missing.status).toBe(400);
  expect(missing.body.error.details.missingFields).toContain('dealValue');
  await priya('PATCH', `/leads/${lead.id}`, { dealValue: 5000 });
  expect((await move('Closed Won')).status).toBe(200);
  const events = await api.db.outboxEvent.findMany({ where: { entityId: lead.id } });
  const count = (type: string) => events.filter((e) => e.type === type).length;
  expect([count('lead.qualified'), count('lead.won'), count('lead.stage_changed')]).toEqual([1, 1, 4]);
  expect(await api.db.leadStageHistory.count({ where: { leadId: lead.id } })).toBe(5);
  const { body } = await priya('GET', `/leads/${lead.id}/activities`);
  expect(body.data.filter((a: { type: string }) => a.type === 'lead.stage_changed')).toHaveLength(4);
});

test('an outdated copy cannot overwrite newer changes', async () => {
  const lead = await newLead(priya);
  expect((await priya('PATCH', `/leads/${lead.id}`, { company: 'One', version: lead.version })).status).toBe(200);
  expect((await priya('PATCH', `/leads/${lead.id}`, { company: 'Two', version: lead.version })).status).toBe(409);
});

test('converting keeps the lead, links its records and happens once', async () => {
  const lead = await newLead(priya, { company: 'Quill & Sons', attribution: { gclid: 'abc123' } });
  await priya('POST', '/notes', { leadId: lead.id, body: 'Wants a quote' });
  const convert = () => priya('POST', `/leads/${lead.id}/convert`, { dealName: 'Quill office', value: 900 });
  const both = await Promise.all([convert(), convert()]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  const deal = both.find((r) => r.status === 201)?.body;
  expect(deal).toMatchObject({ name: 'Quill office', organization: { name: 'Quill & Sons' } });
  expect(JSON.stringify((await priya('GET', `/leads/${lead.id}`)).body)).toContain('abc123');
  expect(await api.db.deal.count({ where: { leadId: lead.id } })).toBe(1);
  const timeline = (await priya('GET', `/activities?dealId=${deal.id}`)).body.data;
  expect(JSON.stringify(timeline)).toContain('Wants a quote');
});

test('private notes stay with their author, in every place they could appear', async () => {
  const lead = await newLead(priya);
  const { body: note } = await priya('POST', '/notes', { leadId: lead.id, body: 'Shared secret plan' });
  const shows = async (client: Client) =>
    (
      JSON.stringify((await client('GET', `/notes?leadId=${lead.id}`)).body) +
      JSON.stringify((await client('GET', `/leads/${lead.id}/activities`)).body)
    ).includes('secret plan');
  expect(await shows(manager)).toBe(true);
  expect((await manager('PATCH', `/notes/${note.id}`, { body: 'Hacked' })).status).toBeGreaterThanOrEqual(400);
  await priya('PATCH', `/notes/${note.id}`, { isPrivate: true });
  expect(await shows(manager)).toBe(false);
  expect(await shows(admin)).toBe(false);
  expect(await shows(priya)).toBe(true);
  await priya('DELETE', `/notes/${note.id}`);
  expect(await shows(priya)).toBe(false);
});

test('files download as attachments and follow the access of their record', async () => {
  const lead = await newLead(priya);
  const form = new FormData();
  form.append('leadId', lead.id);
  form.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'plan "é".html');
  const upload = await priya('POST', '/attachments', form);
  expect(upload.status, JSON.stringify(upload.body)).toBe(201);
  const url = `/attachments/${upload.body.id}/download`;
  const { res } = await priya('GET', url);
  expect(res.body).toBe('<script>alert(1)</script>');
  expect(res.headers['content-type']).toBe('application/octet-stream');
  expect(res.headers['content-disposition']).toMatch(/^attachment; /);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect((await tom('GET', url)).status).toBe(404);
  expect((await tom('DELETE', `/attachments/${upload.body.id}`)).status).toBe(404);
});

test('search text is matched as typed', async () => {
  await newLead(priya, { fullName: 'Percy 100% Sure' });
  expect((await priya('GET', `/leads?search=${encodeURIComponent('100%')}`)).body.data).toHaveLength(1);
  expect((await priya('GET', '/leads?search=%25%25')).body.data).toHaveLength(0);
  expect((await priya('GET', '/leads?search=_')).body.data).toHaveLength(0);
});

test('filters accept only known fields, and bad input names the field', async () => {
  expect((await admin('GET', `/leads?${filter('stageId', 'equals', stage('New'))}`)).status).toBe(200);
  expect((await admin('GET', `/leads?${filter('owner.passwordHash', 'contains', 'a')}`)).status).toBe(400);
  expect((await admin('GET', '/leads?sort=passwordHash')).status).toBe(400);
  const bad = await admin('POST', '/leads', { fullName: '', email: 'nope' });
  expect(bad.status).toBe(400);
  expect(Object.keys(bad.body.error.details.fields)).toEqual(expect.arrayContaining(['email']));
  expect(bad.body.error.requestId).toBeTruthy();
});

test('a repeated Idempotency-Key gives the first answer, not a second record', async () => {
  const headers = { 'idempotency-key': 'key-1' };
  const payload = { title: 'Call once' };
  const [first, second] = [
    await priya('POST', '/tasks', payload, headers),
    await priya('POST', '/tasks', payload, headers),
  ];
  expect(second.status).toBe(201);
  expect(second.body.id).toBe(first.body.id);
  expect(second.res.headers['idempotent-replay']).toBe('true');
  expect((await priya('POST', '/tasks', { title: 'Other' }, headers)).status).toBe(409);
  // The key belongs to one person.
  expect((await tom('POST', '/tasks', payload, headers)).body.id).not.toBe(first.body.id);
  // A failure does not use the key up.
  const retry = { 'idempotency-key': 'key-2' };
  expect((await priya('POST', '/tasks', { title: '' }, retry)).status).toBe(400);
  expect((await priya('POST', '/tasks', { title: 'Now fine' }, retry)).status).toBe(201);
});

test('contacts, organizations, deals and tasks can be created, changed and deleted', async () => {
  const org = (await admin('POST', '/organizations', { name: 'Crud Ltd' })).body;
  const contact = (await admin('POST', '/contacts', { fullName: 'Cora Crud', organizationId: org.id })).body;
  expect(contact.organization.name).toBe('Crud Ltd');
  const deal = (await admin('POST', '/deals', { name: 'Crud deal', organizationId: org.id, contactId: contact.id }))
    .body;
  const task = (await admin('POST', '/tasks', { title: 'Crud task', dealId: deal.id })).body;
  for (const [url, patch] of [
    [`/organizations/${org.id}`, { industry: 'Retail' }],
    [`/contacts/${contact.id}`, { jobTitle: 'Buyer' }],
    [`/deals/${deal.id}`, { name: 'Renamed deal' }],
    [`/tasks/${task.id}`, { status: 'DONE' }],
  ] as const) {
    const { status, body } = await admin('PATCH', url, patch);
    expect(status, url).toBe(200);
    expect(body).toMatchObject(patch);
  }
  for (const url of [`/tasks/${task.id}`, `/deals/${deal.id}`, `/contacts/${contact.id}`, `/organizations/${org.id}`]) {
    expect((await admin('DELETE', url)).status, url).toBe(204);
    expect((await admin('GET', url)).status, url).toBe(404);
  }
});

test('settings are for admins, and a stage in use cannot be deleted', async () => {
  const input = { name: 'Parked', color: 'gray', category: 'OPEN' };
  expect((await manager('POST', '/lead-stages', input)).status).toBe(403);
  expect((await manager('PATCH', '/settings', { name: 'Mine' })).status).toBe(403);
  const added = await admin('POST', '/lead-stages', input);
  expect(added.status).toBe(201);
  const parked = added.body.data.find((s: { name: string }) => s.name === 'Parked');
  expect((await admin('DELETE', `/lead-stages/${parked.id}`)).status).toBe(204);
  expect((await admin('DELETE', `/lead-stages/${stage('New')}`)).status).toBe(409);
  expect((await admin('PATCH', '/settings', { name: 'Renamed' })).body.name).toBe('Renamed');
  const audit = (await admin('GET', '/audit?pageSize=100')).body.data.map((a: { action: string }) => a.action);
  expect(audit).toEqual(expect.arrayContaining(['auth.login']));
});

test('a guessed email does not open a contact someone else works with', async () => {
  const theirs = await newLead(tom, { fullName: 'Hidden Person', email: 'hidden@example.org', phone: '+12125550177' });
  await tom('POST', `/leads/${theirs.id}/convert`, { dealName: 'Tom deal' });
  const guess = await newLead(priya, { fullName: 'Guess', email: 'hidden@example.org', allowDuplicate: true });
  const { status, body } = await priya('POST', `/leads/${guess.id}/convert`, { dealName: 'Guess deal' });
  expect(status).toBe(201);
  expect(body.contact.name).toBe('Guess');
  const found = (await priya('GET', '/contacts?search=hidden')).body.data;
  expect(found.map((c: { fullName: string }) => c.fullName)).toEqual(['Guess']);
});

test('handing over a lead does not show the new owner’s other records', async () => {
  const lead = await newLead(manager, { ownerId: await api.userId('priya') });
  await admin('POST', `/leads/${lead.id}/convert`, { dealName: 'Moved deal' });
  const deal = await api.db.deal.findFirstOrThrow({ where: { leadId: lead.id } });
  await api.db.deal.update({ where: { id: deal.id }, data: { ownerId: await api.userId('tom') } });
  const { status, body } = await priya('PATCH', `/leads/${lead.id}`, { company: 'New name' });
  expect(status).toBe(200);
  expect(body.deals).toEqual([]);
});

test('rate limits answer 429, and signing in has its own stricter one', async () => {
  const small = await startApi({ RATE_LIMIT_API: '3', RATE_LIMIT_AUTH: '2' });
  try {
    const signIns = [];
    for (let i = 0; i < 4; i++)
      signIns.push(
        (
          await small.send({
            method: 'POST',
            url: '/api/v1/auth/login',
            payload: { email: `nobody${i}@example.org`, password: 'x' },
          })
        ).status,
      );
    expect(signIns).toEqual([401, 401, 429, 429]);
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await small.send({ method: 'GET', url: '/api/v1/leads' })).status);
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  } finally {
    await small.stop();
  }
});

test('menus come from the cache, follow every change, and survive damaged entries', async () => {
  const names = async () => (await priya('GET', '/lookups')).body.sources.map((s: { name: string }) => s.name);
  const before = await names();
  // Changed behind the back of the API, so an answer without it came from the cache.
  await api.db.leadSource.create({ data: { key: 'hidden', name: 'Hidden' } });
  expect(await names()).toEqual(before);
  expect((await admin('POST', '/sources', { name: 'Fair', isActive: true })).status).toBe(201);
  expect(await names()).toEqual(expect.arrayContaining(['Fair', 'Hidden']));
  const prefix = api.deps.redis.options.keyPrefix ?? '';
  const kept = (await api.deps.redis.keys(`${prefix}cache:reference:*`)).filter((key) => !key.endsWith(':version'));
  expect(kept.length).toBeGreaterThan(0);
  for (const key of kept) await api.deps.redis.set(key.slice(prefix.length), '{"users":1}');
  expect(await names()).toContain('Fair');
});

test('the dashboard is kept for one person only and shows their own changes at once', async () => {
  const total = async (who: typeof admin) => (await who('GET', '/dashboard')).body.totals.totalLeads as number;
  const [all, own] = [await total(admin), await total(priya)];
  expect(own).toBeLessThan(all);
  expect((await priya('POST', '/leads', { fullName: 'Cache Test' })).status).toBe(201);
  expect(await total(priya)).toBe(own + 1);
});

test('a lead says who did something there last, without giving away private notes', async () => {
  const [admin, manager] = await Promise.all([api.as('admin'), api.as('manager')]);
  const { id, version } = (await admin('POST', '/leads', { fullName: 'Last Change' })).body;
  const last = async (client: Client) => (await client('GET', `/leads/${id}`)).body.lastChange;
  expect((await last(manager)).by.id).toBe(await api.userId('admin'));
  await manager('PATCH', `/leads/${id}`, { version, company: 'Acme' });
  const seen = await last(admin);
  expect(seen).toMatchObject({ by: { id: await api.userId('manager') }, via: null });
  expect(Date.now() - Date.parse(seen.at)).toBeLessThan(60_000);
  // Reminders and labels touch the row, but nobody did that.
  await api.db.lead.update({ where: { id }, data: { aiLabel: 'HOT' } });
  expect(await last(admin)).toEqual(seen);
  expect((await admin('POST', '/notes', { leadId: id, body: 'Secret', isPrivate: true })).status).toBeLessThan(300);
  expect(await last(manager)).toEqual(seen);
  expect((await last(admin)).by.id).toBe(await api.userId('admin'));
});
