import { processWebhookEvent } from '@pentacrm/application';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

const KEY = 'a-key-for-the-forms-server-0123456789';
const PAGE = '/connectors/website-forms';
let api: Api;
let admin: Client;

beforeAll(async () => {
  api = await startApi();
  admin = await api.as('admin');
});
afterAll(() => api.stop());

const call = (method: 'GET' | 'POST' | 'OPTIONS', payload?: object | string, headers: object = {}, query = '') =>
  api.send({
    method,
    url: `/api/v1/submissions${query}`,
    headers: { 'x-pentacrm': '', 'x-api-key': KEY, 'content-type': 'application/json', ...headers },
    ...(payload === undefined ? {} : { payload }),
  });
const post = (payload: object | string, headers?: object) => call('POST', payload, headers);
const list = (query = '') => call('GET', undefined, {}, query);
const leadOf = (id: string) =>
  api.db.lead.findUniqueOrThrow({
    where: { id },
    include: {
      touches: true,
      campaign: true,
      source: true,
      notes: true,
      customValues: { include: { definition: true } },
    },
  });
const added = async (payload: object) => {
  const { status, body } = await post(payload);
  expect(status, JSON.stringify(body)).toBe(201);
  return leadOf(body.leadId);
};

test('nothing is taken before it is connected, and then only with the key', async () => {
  expect((await post({ name: 'Early' })).status).toBe(404);
  expect((await list()).status).toBe(404);
  const secrets = { apiKey: KEY };
  expect((await (await api.as('priya'))('PUT', `${PAGE}/config`, { config: {}, secrets })).status).toBe(403);
  expect((await admin('PUT', `${PAGE}/config`, { config: {}, secrets: { apiKey: 'short' } })).status).toBe(400);
  const saved = await admin('PUT', `${PAGE}/config`, { config: {}, secrets });
  expect(saved.body).toMatchObject({
    webhookUrl: 'http://localhost:3100/api/v1/submissions',
    connection: { status: 'CONNECTED', secretsSet: ['apiKey'] },
  });
  expect(JSON.stringify(saved.body)).not.toContain(KEY);

  const before = await api.db.lead.count();
  for (const key of ['', 'wrong', `${KEY}x`]) {
    const refused = await post({ name: 'No key' }, { 'x-api-key': key });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toMatchObject({ code: 'UNAUTHENTICATED', message: expect.stringMatching(/API key/) });
    expect((await call('GET', undefined, { 'x-api-key': key })).status).toBe(401);
  }
  expect(await api.db.lead.count()).toBe(before);
  // Only its own address takes submissions.
  const shared = { method: 'POST' as const, url: '/api/v1/webhooks/website-forms', payload: { name: 'x' } };
  expect((await api.send({ ...shared, headers: { 'x-pentacrm': '', 'x-api-key': KEY } })).status).toBe(404);
  // The key must never work from a web page.
  const browser = await post({}, { origin: 'https://shop.example', 'x-api-key': '' });
  expect(browser.res.headers).not.toHaveProperty('access-control-allow-origin');
});

test('a full submission fills the lead, its visit, campaign, source and custom fields', async () => {
  for (const field of [
    { label: 'Budget', type: 'NUMBER' },
    { label: 'Preferred plan', type: 'SELECT', options: ['Basic', 'Pro'] },
    { label: 'Newsletter', type: 'BOOLEAN' },
    { label: 'Must have', type: 'TEXT', isRequired: true },
  ])
    expect((await admin('POST', '/custom-fields', { recordType: 'LEAD', options: [], ...field })).status).toBe(201);
  const lead = await added({
    formType: 'contact_us',
    source: 'referral',
    name: 'Ana Silva',
    email: 'Ana@Example.org',
    phone: '+351 912 345 678',
    company: 'Silva Lda',
    jobTitle: 'Owner',
    message: 'Please call me.',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'Spring',
    utm_term: 'crm',
    utm_content: 'blue',
    gclid: 'Case-Sensitive_1',
    landingPage: 'https://shop.example/start',
    referrer: 'https://google.example/',
    campaign: 'Spring sale',
    campaignId: '778899',
    adGroup: 'Group A',
    consent: { adUserData: true, adPersonalization: false },
    budget: '5000',
    'Preferred plan': 'Pro',
    newsletter: 'on',
    services: ['SEO', 'Design'],
  });
  expect(lead).toMatchObject({
    fullName: 'Ana Silva',
    emailNormalized: 'ana@example.org',
    phone: '+351 912 345 678',
    company: 'Silva Lda',
    jobTitle: 'Owner',
    source: { key: 'referral' },
    adPlatform: 'google_ads',
    adGroup: 'Group A',
    campaign: { name: 'Spring sale', externalId: '778899' },
    adUserDataConsent: 'GRANTED',
    adPersonalizationConsent: 'DENIED',
    isDemo: false,
  });
  expect(lead.description?.split('\n')).toEqual(
    expect.arrayContaining(['Please call me.', 'Form: contact_us', 'Services: SEO, Design']),
  );
  expect(lead.touches.find((t) => t.kind === 'LAST')).toMatchObject({
    utmSource: 'google',
    utmMedium: 'cpc',
    utmCampaign: 'Spring',
    utmTerm: 'crm',
    utmContent: 'blue',
    gclid: 'Case-Sensitive_1',
    landingPageUrl: 'https://shop.example/start',
    referrerUrl: 'https://google.example/',
  });
  expect(Object.fromEntries(lead.customValues.map((v) => [v.definition.key, v.value]))).toEqual({
    budget: 5000,
    preferred_plan: 'Pro',
    newsletter: true,
  });
});

test('blank, null, missing and unusable values never cost the lead', async () => {
  for (const nothing of [
    {},
    { name: '', email: null, phone: '  ', message: '', source: '', formType: null, budget: '' },
  ])
    expect(await added(nothing)).toMatchObject({
      fullName: 'Unknown',
      email: null,
      phone: null,
      description: null,
      source: { key: 'website' },
      touches: [],
      customValues: [],
    });
  expect(await added({ email: 'only@example.org' })).toMatchObject({ fullName: 'only@example.org' });
  expect(await added({ phone: 912345678 })).toMatchObject({ phone: '912345678' });
  const odd = await added({
    name: 'Odd\u0000 one',
    email: 'not an address',
    phone: '9'.repeat(80),
    source: 'A partner nobody added',
    landing_page: 'javascript:alert(1)',
    submittedAt: '9999-99-99',
    budget: 'a lot',
    'Preferred plan': 'Gold',
    ownerId: 'x',
    stageId: 'y',
    constructor: 'z',
    note: '\ud83d',
  });
  expect(odd).toMatchObject({
    fullName: 'Odd one',
    email: null,
    source: { key: 'website' },
    ownerId: null,
    customValues: [],
  });
  for (const line of [
    'Email as entered: not an address',
    'Source: A partner nobody added',
    `Phone: ${'9'.repeat(80)}`,
    'Budget: a lot',
    'Preferred plan: Gold',
    'Landing page: javascript:alert(1)',
  ])
    expect(odd.description).toContain(line);
  const long = await added({ name: 'Long', message: 'm'.repeat(30_000), last: 'the end' });
  expect(long.description).toHaveLength(5000);
  // The notes have no author, and the lead page can still show them.
  const shown = await admin('GET', `/notes?leadId=${long.id}`);
  expect(shown.status, JSON.stringify(shown.body)).toBe(200);
  expect(shown.body.data).toHaveLength(long.notes.length);
  expect(long.notes.map((n) => n.body).join('')).toBe(`${'m'.repeat(30_000)}\nLast: the end`);
});

test('bodies that are not one object are refused with a reason', async () => {
  const before = await api.db.lead.count();
  for (const [body, reason] of [
    ['{"name":', /not valid JSON/],
    ['[]', /one JSON object/],
    ['null', /one JSON object/],
  ] as const) {
    const refused = await post(body);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(reason) });
  }
  expect((await post('<a/>', { 'content-type': 'application/xml' })).status).toBe(400);
  expect((await post({ big: 'x'.repeat(100_001) })).status).toBe(413);
  expect(await api.db.lead.count()).toBe(before);
  const form = await post('name=Fay+Form&service=A&service=B&phone=', {
    'content-type': 'application/x-www-form-urlencoded',
  });
  expect(await leadOf(form.body.leadId)).toMatchObject({ fullName: 'Fay Form', description: 'Service: A, B' });
});

test('repeating an ID adds nothing, also at the same moment', async () => {
  const body = { submissionId: 'r-1', formType: 'repeat', name: 'Rita', email: 'rita@example.org' };
  const both = await Promise.all([post(body), post(body)]);
  expect(both.map((r) => r.body.isRepeat).sort()).toEqual([false, true]);
  const again = await post(body);
  expect(again).toMatchObject({ status: 200, body: { isRepeat: true, status: 'created', submissionId: 'r-1' } });
  expect(await api.db.lead.count({ where: { emailNormalized: 'rita@example.org' } })).toBe(1);
  // Another form that also counts from r-1, by the same person: a new lead, flagged and not merged.
  const other = await post({ ...body, formType: 'other' });
  expect(other.status).toBe(201);
  expect(await api.db.duplicateMatch.count({ where: { leadId: other.body.leadId, status: 'PENDING' } })).toBe(1);
});

test('a submission survives a problem on our side', async () => {
  await api.db.leadStage.updateMany({ data: { isActive: false } });
  const failed = await post({ submissionId: 'f-1', name: 'Fred' });
  await api.db.leadStage.updateMany({ data: { isActive: true } });
  expect(failed).toMatchObject({
    status: 202,
    body: { status: 'failed', leadId: null, error: 'Add a lead stage first' },
  });
  expect((await admin('POST', `/webhook-events/${failed.body.id}/replay`)).status).toBe(204);
  await processWebhookEvent(api.deps, failed.body.id, false);
  const { body } = await list('?submissionId=f-1');
  expect(body.data).toMatchObject([{ status: 'created', error: null }]);
  expect(await leadOf(body.data[0].leadId)).toMatchObject({ fullName: 'Fred' });
});

test('GET lists what arrived, and never what people wrote', async () => {
  await post({ formType: 'listing', source: 'Shop', name: 'Lia', email: 'lia@example.org', phone: '' });
  await post({ formType: 'listing', source: 'Fair', name: 'Leo' });
  const { status, body } = await list('?formType=listing');
  expect(status).toBe(200);
  expect(body).toMatchObject({ total: 2, page: 1, pageSize: 25 });
  expect(body.data[1]).toMatchObject({
    formType: 'listing',
    source: 'Shop',
    fields: ['formType', 'source', 'name', 'email'],
  });
  expect(JSON.stringify(body)).not.toMatch(/lia@example|"Lia"/);
  expect((await list('?formType=listing&source=Fair')).body.total).toBe(1);
  expect((await list('?formType=unknown')).body).toMatchObject({ data: [], total: 0 });
  // Blank and unusable values count as left out.
  const all = (await list()).body.total;
  for (const query of ['?formType=&source=&page=&pageSize=', '?page=-1&pageSize=abc', '?page=1&page=2&other=x'])
    expect(await list(query)).toMatchObject({ status: 200, body: { total: all, page: 1, pageSize: 25 } });
  expect((await list('?page=2&pageSize=1&formType=listing')).body.data).toHaveLength(1);
});

test('the test button makes a lead that is marked as a test', async () => {
  expect((await admin('POST', `${PAGE}/test-event`)).status).toBe(204);
  const event = await api.db.webhookEvent.findFirstOrThrow({ where: { isTest: true } });
  await processWebhookEvent(api.deps, event.id, false);
  const { body } = await list('?formType=Test%20form');
  expect(await leadOf(body.data[0].leadId)).toMatchObject({ fullName: 'Sample Person', isDemo: true });
});

test('the API description names both requests and their key', async () => {
  const { body } = await api.send({ method: 'GET', url: '/api/docs/json', headers: { cookie: admin.cookie } });
  const path = body.paths['/api/v1/submissions'] ?? body.paths['/api/v1/submissions/'];
  for (const method of ['get', 'post']) expect(path[method].security).toEqual([{ apiKey: [] }]);
});
