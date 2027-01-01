import {
  dueConversions,
  processWebhookEvent,
  runConversion,
  startConversion,
  submitForm,
  type FormAccess,
} from '@pentacrm/application';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let manager: Client;
let priya: Client;
const SITE = 'https://www.shop.example';

beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_FORMS: '1000', FORM_ALLOWED_ORIGINS: 'https://everywhere.example' });
  [admin, manager, priya] = await Promise.all([api.as('admin'), api.as('manager'), api.as('priya')]);
});
afterAll(() => api.stop());

const visitor = (method: 'GET' | 'POST' | 'OPTIONS', url: string, payload?: object, origin: string | null = SITE) =>
  api.send({
    method,
    url: `/api/v1/public/forms/${url}`,
    // No session and no x-pentacrm header, as in a visitor's browser.
    headers: { 'x-pentacrm': '', ...(origin ? { origin } : {}) },
    ...(payload ? { payload } : {}),
  });
const makeForm = async (over: object = {}) => {
  const { body, status } = await manager('POST', '/forms', {
    name: 'Contact us',
    fields: [
      { key: 'fullName', label: 'Name', type: 'text', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      { key: 'phone', label: 'Phone', type: 'tel' },
      { key: 'utm_campaign', label: 'Campaign', type: 'hidden', value: 'Fallback campaign' },
    ],
    allowedOrigins: [`${SITE}/contact?x=1`],
    ...over,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body as { id: string; publicKey: string; allowedOrigins: string[] };
};
const answer = (email: string, over: object = {}) => ({
  submissionKey: `key-${email}`,
  values: { fullName: 'Vera Visitor', email },
  ...over,
});
const leadOf = (email: string) =>
  api.db.lead.findFirstOrThrow({
    where: { emailNormalized: email },
    include: { touches: true, campaign: true, source: true, owner: true },
    orderBy: { createdAt: 'desc' },
  });

test('forms are managed by those who may, and only known fields are accepted', async () => {
  expect((await priya('GET', '/forms')).status).toBe(403);
  const valid = { name: 'x', fields: [{ key: 'email', label: 'Email', type: 'email' }] };
  expect((await priya('POST', '/forms', valid)).status).toBe(403);
  const form = await makeForm();
  expect(form.allowedOrigins).toEqual([SITE]);
  const wrong = (fields: object[]) => manager('PUT', `/forms/${form.id}`, { name: 'x', fields });
  expect((await wrong([{ key: 'ownerId', label: 'Owner', type: 'text' }])).status).toBe(400);
  const email = { key: 'email', label: 'Email', type: 'email' };
  expect((await wrong([email, email])).status).toBe(400);
  expect((await wrong([{ key: 'fullName', label: 'Name', type: 'text' }])).status).toBe(200);
  expect((await manager('POST', `/forms/${form.id}/publish`)).body.error.message).toMatch(/email or phone/);
  expect((await manager('DELETE', `/forms/${form.id}`)).status).toBe(204);
});

test('a published form works on its own websites and nowhere else', async () => {
  const { id, publicKey } = await makeForm();
  expect((await visitor('GET', publicKey)).status).toBe(404);
  await manager('POST', `/forms/${id}/publish`);

  const definition = await visitor('GET', publicKey);
  expect(definition.status).toBe(200);
  expect(definition.res.headers['access-control-allow-origin']).toBe(SITE);
  expect(Object.keys(definition.body)).toEqual(['fields', 'submitLabel']);
  // What a hidden field holds is nobody else's business.
  expect(JSON.stringify(definition.body)).not.toContain('Fallback campaign');
  const preflight = await visitor('OPTIONS', `${publicKey}/submissions`);
  expect(preflight.status).toBe(204);
  expect(preflight.res.headers['access-control-allow-headers']).toBe('content-type');

  const other = 'https://evil.example';
  const refused = await visitor('POST', `${publicKey}/submissions`, answer('evil@example.org'), other);
  expect(refused.status).toBe(403);
  expect(refused.res.headers['access-control-allow-origin']).toBeUndefined();
  expect((await visitor('OPTIONS', publicKey, undefined, other)).res.headers).not.toHaveProperty(
    'access-control-allow-origin',
  );
  expect((await visitor('GET', publicKey, undefined, 'https://everywhere.example')).status).toBe(200);
  // A server of the customer sends no origin.
  expect((await visitor('GET', publicKey, undefined, null)).status).toBe(200);

  await manager('POST', `/forms/${id}/disable`);
  expect((await visitor('POST', `${publicKey}/submissions`, answer('late@example.org'))).status).toBe(404);
  expect(
    await api.db.lead.count({ where: { emailNormalized: { in: ['evil@example.org', 'late@example.org'] } } }),
  ).toBe(0);
});

test('an answer becomes one lead with its attribution and consent', async () => {
  const { id, publicKey } = await makeForm({ defaultOwnerId: await api.userId('priya') });
  await manager('POST', `/forms/${id}/publish`);
  const send = (body: object) => visitor('POST', `${publicKey}/submissions`, body);

  const bad = await send({ ...answer('not-valid'), values: { fullName: '', email: 'not an address', phone: '12' } });
  expect(bad.status).toBe(400);
  expect(Object.keys(bad.body.error.details.fields).sort()).toEqual(['email', 'fullName', 'phone']);
  // The page has to be able to read why.
  expect(bad.res.headers['access-control-allow-origin']).toBe(SITE);

  const at = new Date(Date.now() - 5 * 86_400_000).toISOString();
  const body = answer('vera@example.org', {
    values: { fullName: 'Vera Visitor', email: 'vera@example.org', ownerId: 'x', stageId: 'y' },
    firstTouch: { utm_source: 'newsletter', landing_page: 'https://www.shop.example/start', at },
    lastTouch: { gclid: 'Case-Sensitive_1', utm_campaign: 'Spring', landing_page: 'javascript:alert(1)', junk: 'x' },
    consent: { adUserData: true, adPersonalization: false },
  });
  const both = await Promise.all([send(body), send(body)]);
  expect(both.map((r) => r.status)).toEqual([200, 200]);
  expect(await api.db.lead.count({ where: { emailNormalized: 'vera@example.org' } })).toBe(1);
  const lead = await leadOf('vera@example.org');
  expect(lead).toMatchObject({
    adPlatform: 'google_ads',
    adUserDataConsent: 'GRANTED',
    adPersonalizationConsent: 'DENIED',
    source: { key: 'website' },
    campaign: { name: 'Spring', platform: 'google_ads' },
    ownerId: await api.userId('priya'),
  });
  expect(lead.touches.find((t) => t.kind === 'FIRST')).toMatchObject({
    utmSource: 'newsletter',
    occurredAt: new Date(at),
  });
  expect(lead.touches.find((t) => t.kind === 'LAST')).toMatchObject({
    gclid: 'Case-Sensitive_1',
    landingPageUrl: null,
  });

  // The same person again, later: kept, and flagged instead of merged.
  await send({ ...body, submissionKey: 'another-visit' });
  expect(await api.db.duplicateMatch.count({ where: { existingLeadId: lead.id, status: 'PENDING' } })).toBe(1);

  const quiet = answer('plain@example.org');
  await send(quiet);
  expect(await leadOf('plain@example.org')).toMatchObject({
    adUserDataConsent: 'UNSPECIFIED',
    touches: expect.arrayContaining([expect.objectContaining({ utmCampaign: 'Fallback campaign' })]),
  });
  const robot = await send({ ...answer('robot@example.org'), website_url: 'https://spam.example' });
  expect(robot.status).toBe(200);
  expect(await api.db.lead.count({ where: { emailNormalized: 'robot@example.org' } })).toBe(0);
});

test('a lead is not lost when its salesperson has left', async () => {
  const { id, publicKey } = await makeForm({ defaultOwnerId: await api.userId('marcus') });
  await manager('POST', `/forms/${id}/publish`);
  await api.db.user.update({ where: { id: await api.userId('marcus') }, data: { status: 'DISABLED' } });
  const access: FormAccess = { origin: SITE, allowedOrigins: [] };
  await submitForm(api.deps, publicKey, answer('orphan@example.org'), access);
  expect((await leadOf('orphan@example.org')).ownerId).toBeNull();
});

// ───────────── Google lead forms ─────────────

const KEY = 'webhook-key-long-enough';
const google = (body: object, key = 'google-ads-lead-forms') =>
  api.send({ method: 'POST', url: `/api/v1/webhooks/${key}`, payload: body, headers: { 'x-pentacrm': '' } });
const lead = (id: string, email: string, over: object = {}) => ({
  lead_id: id,
  google_key: KEY,
  campaign_id: 777,
  gcl_id: 'G-click',
  user_column_data: [
    { column_id: 'FULL_NAME', string_value: 'Gina Google' },
    { column_id: 'EMAIL', string_value: email },
    { column_id: 'CITY', string_value: 'Porto' },
  ],
  ...over,
});
const eventOf = (externalId: string) => api.db.webhookEvent.findFirstOrThrow({ where: { externalId } });

test('demo mode takes nothing from outside, but its own test event works', async () => {
  expect((await google(lead('D1', 'd1@example.org'))).status).toBe(404);
  expect((await google({}, 'gmail')).status).toBe(404);
  expect((await priya('POST', '/connectors/google-ads-lead-forms/test-event')).status).toBe(403);
  expect((await admin('POST', '/connectors/google-ads-lead-forms/test-event')).status).toBe(204);
  const event = await api.db.webhookEvent.findFirstOrThrow({ orderBy: { receivedAt: 'desc' } });
  await processWebhookEvent(api.deps, event.id, false);
  const made = await api.db.lead.findUniqueOrThrow({
    where: { id: (await eventOf(event.externalId)).resultLeadId ?? '' },
    include: { tags: { include: { tag: true } } },
  });
  expect(made).toMatchObject({ fullName: 'Sample Person', isDemo: true });
  expect(made.tags.map((t) => t.tag.name)).toEqual(['Test']);
});

test('a lead form answer arrives once, and only with the key', async () => {
  const saved = await admin('PUT', '/connectors/google-ads-lead-forms/config', {
    config: {},
    secrets: { googleKey: KEY },
  });
  expect(saved.body).toMatchObject({
    webhookUrl: 'http://localhost:3100/api/v1/webhooks/google-ads-lead-forms',
    connection: { status: 'CONNECTED' },
  });
  expect((await priya('GET', '/connectors/google-ads-lead-forms')).body.webhookUrl).toBeNull();

  expect((await google(lead('L1', 'gina@example.org', { google_key: 'guess' }))).status).toBe(403);
  expect((await google({ google_key: KEY })).status).toBe(400);
  const [first, again] = [await google(lead('L1', 'gina@example.org')), await google(lead('L1', 'gina@example.org'))];
  expect([first.status, again.status, first.body]).toEqual([200, 200, {}]);
  const event = await eventOf('L1');
  expect(JSON.stringify(event)).not.toContain(KEY);
  expect(await api.db.outboxEvent.count({ where: { type: 'webhook.received', entityId: event.id } })).toBe(1);

  await Promise.all([processWebhookEvent(api.deps, event.id, false), processWebhookEvent(api.deps, event.id, false)]);
  await processWebhookEvent(api.deps, event.id, false);
  expect(await api.db.lead.count({ where: { emailNormalized: 'gina@example.org' } })).toBe(1);
  expect(await leadOf('gina@example.org')).toMatchObject({
    description: 'City: Porto',
    isDemo: false,
    adUserDataConsent: 'UNSPECIFIED',
    source: { key: 'google_lead_form' },
    campaign: { externalId: '777', platform: 'google_ads' },
  });
  expect((await leadOf('gina@example.org')).touches[0]).toMatchObject({ gclid: 'G-click', googleLeadId: 'L1' });

  const list = await admin('GET', '/connectors/google-ads-lead-forms/events');
  expect(list.body.data[0]).toMatchObject({ externalId: 'L1', status: 'PROCESSED' });
  expect(JSON.stringify(list.body)).not.toContain('gina@example.org');
  expect((await manager('GET', '/connectors/google-ads-lead-forms/events')).status).toBe(403);
});

test('a failed event says why, and can be processed again', async () => {
  await google(lead('L2', 'second@example.org'));
  const { id } = await eventOf('L2');
  await api.db.leadStage.updateMany({ data: { isActive: false } });
  await processWebhookEvent(api.deps, id, false);
  expect(await eventOf('L2')).toMatchObject({ status: 'FAILED', error: 'Add a lead stage first' });
  await api.db.leadStage.updateMany({ data: { isActive: true } });
  expect((await manager('POST', `/webhook-events/${id}/replay`)).status).toBe(403);
  expect((await admin('POST', `/webhook-events/${id}/replay`)).status).toBe(204);
  await processWebhookEvent(api.deps, id, false);
  expect((await eventOf('L2')).status).toBe('PROCESSED');
  expect((await admin('POST', `/webhook-events/${id}/replay`)).status).toBe(409);
});

// ───────────── Conversions ─────────────

const manageApi = {
  calls: [] as { path: string; json: { validateOnly?: boolean; destinations?: object[]; events?: object[] } | null }[],
  ingest: { status: 200, body: { requestId: 'req-1' } as object },
  status: { requestStatusPerDestination: [{ requestStatus: 'PROCESSING' }] } as object,
};
const dataManager: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === 'oauth2.googleapis.com')
    return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
  manageApi.calls.push({ path: url.pathname, json: init?.body ? JSON.parse(String(init.body)) : null });
  return url.pathname.endsWith(':retrieve')
    ? Response.json(manageApi.status)
    : Response.json(manageApi.ingest.body, { status: manageApi.ingest.status });
};
beforeEach(() => {
  api.outside.fetch = dataManager;
  manageApi.calls.length = 0;
  manageApi.ingest = { status: 200, body: { requestId: 'req-1' } };
  manageApi.status = { requestStatusPerDestination: [{ requestStatus: 'PROCESSING' }] };
});
const adsConfig = (over: object = {}) => ({
  config: {
    operatingAccountId: '123-456-7890',
    qualifiedActionId: '11',
    wonActionId: '22',
    notQualifiedActionId: '33',
    currency: 'USD',
    uploadMode: 'live',
    ...over,
  },
});
const stageIds = async () => {
  const stages = await api.db.leadStage.findMany();
  const idOf = (category: string) => stages.find((s) => s.category === category)?.id ?? '';
  return {
    open: idOf('OPEN'),
    qualified: idOf('QUALIFIED'),
    notQualified: idOf('NOT_QUALIFIED'),
    won: idOf('WON'),
  };
};
const newLead = async (email: string, over: object = {}) => {
  const { body, status } = await manager('POST', '/leads', {
    fullName: 'Conversion Lead',
    email,
    dealValue: 500,
    currency: 'EUR',
    adUserDataConsent: 'GRANTED',
    attribution: { gclid: 'Gclid-1' },
    ...over,
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body.id as string;
};
const conversionOf = (leadId: string, milestone: 'QUALIFIED' | 'NOT_QUALIFIED' | 'CLOSED_WON' = 'QUALIFIED') =>
  api.db.conversionEvent.findUnique({ where: { leadId_milestone: { leadId, milestone } } });
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const qualify = async (email: string, over: object = {}) => {
  const leadId = await newLead(email, over);
  await api.db.lead.update({ where: { id: leadId }, data: { qualifiedAt: new Date('2026-05-01T10:00:00Z') } });
  const id = await startConversion(api.deps, leadId, 'QUALIFIED');
  if (!id) throw new Error('No conversion was recorded');
  return { leadId, id };
};

test('demo conversions are simulated, labelled, and contact nobody', async () => {
  const leadId = await newLead('demo-conversion@example.org');
  const { qualified } = await stageIds();
  await manager('POST', `/leads/${leadId}/stage`, { stageId: qualified });
  expect(await api.db.outboxEvent.count({ where: { type: 'lead.qualified', entityId: leadId } })).toBe(1);
  const id = (await startConversion(api.deps, leadId, 'QUALIFIED')) ?? '';
  await runConversion(api.deps, id);
  expect(await conversionOf(leadId)).toMatchObject({ status: 'SUBMITTED', isDemo: true });
  await runConversion(api.deps, id, later(2));
  expect(await conversionOf(leadId)).toMatchObject({ status: 'SUCCEEDED', isDemo: true });
  expect(manageApi.calls).toEqual([]);
});

test('a real upload is only a success once Google has processed it', async () => {
  const early = await admin('POST', '/connectors/google-ads-data-manager/connect');
  expect([early.status, early.body.error.message]).toEqual([400, expect.stringMatching(/settings first/)]);
  await admin('PUT', '/connectors/google-ads-data-manager/config', adsConfig());
  const { url } = (await admin('POST', '/connectors/google-ads-data-manager/connect')).body;
  const state = new URL(url).searchParams.get('state') ?? '';
  await admin('GET', `/connectors/oauth/callback?${new URLSearchParams({ state, code: 'c' })}`);
  expect((await admin('GET', '/connectors/google-ads-data-manager')).body.connection.status).toBe('CONNECTED');
  manageApi.calls.length = 0;

  const { leadId, id } = await qualify('real@gmail.com');
  await Promise.all([runConversion(api.deps, id), runConversion(api.deps, id)]);
  expect(manageApi.calls).toHaveLength(1);
  const event = manageApi.calls[0]?.json?.events?.[0];
  expect(event).toMatchObject({
    eventTimestamp: '2026-05-01T10:00:00.000Z',
    conversionValue: 500,
    currency: 'EUR',
    adIdentifiers: { gclid: 'Gclid-1' },
  });
  expect(JSON.stringify(event)).not.toContain('real@gmail.com');
  expect(await conversionOf(leadId)).toMatchObject({ status: 'SUBMITTED', requestId: 'req-1', processedAt: null });

  await runConversion(api.deps, id, later(10));
  expect(manageApi.calls).toHaveLength(1);
  await runConversion(api.deps, id, later(31));
  expect((await conversionOf(leadId))?.status).toBe('SUBMITTED');
  manageApi.status = { requestStatusPerDestination: [{ requestStatus: 'SUCCESS' }] };
  expect(await dueConversions(api.deps, later(75))).toContain(id);
  await runConversion(api.deps, id, later(75));
  expect((await conversionOf(leadId))?.status).toBe('SUCCEEDED');

  // The same milestone again changes nothing. The other one is its own conversion.
  expect(await startConversion(api.deps, leadId, 'QUALIFIED')).toBe(id);
  await runConversion(api.deps, id, later(80));
  await api.db.lead.update({ where: { id: leadId }, data: { wonAt: new Date() } });
  const won = await startConversion(api.deps, leadId, 'CLOSED_WON');
  expect(won).not.toBe(id);
  const log = (await manager('GET', `/conversions/${id}`)).body.logs;
  expect(log.map((l: { outcome: string }) => l.outcome)).toEqual(['succeeded', 'processing', 'accepted']);
});

test('a lead that is not qualified is reported under its own action, worth nothing', async () => {
  const leadId = await newLead('wrong-number@example.org');
  const { open, qualified, notQualified } = await stageIds();
  const move = async (stageId: string) =>
    expect((await manager('POST', `/leads/${leadId}/stage`, { stageId })).status).toBe(200);
  // No reason is asked for, and going back and returning is not a second one.
  for (const stageId of [qualified, notQualified, open, notQualified]) await move(stageId);
  expect(await api.db.outboxEvent.count({ where: { type: 'lead.not_qualified', entityId: leadId } })).toBe(1);
  expect(await api.db.lead.findUnique({ where: { id: leadId } })).toMatchObject({ lostAt: null, lostReason: null });

  const id = (await startConversion(api.deps, leadId, 'NOT_QUALIFIED')) ?? '';
  await runConversion(api.deps, id);
  expect(manageApi.calls).toHaveLength(1);
  const sent = manageApi.calls[0]?.json;
  expect(sent?.destinations).toMatchObject([{ productDestinationId: '33' }]);
  // The deal value of 500 would make a bad lead look like a good one.
  expect(sent?.events).toMatchObject([{ conversionValue: 0, currency: 'EUR', adIdentifiers: { gclid: 'Gclid-1' } }]);

  const good = await startConversion(api.deps, leadId, 'QUALIFIED');
  expect(good).not.toBe(id);
  expect(await conversionOf(leadId)).toMatchObject({ conversionActionId: '11' });
});

test('nothing is sent without consent, identifiers or a real lead', async () => {
  const cases = [
    ['none@example.org', { adUserDataConsent: 'UNSPECIFIED' }, 'REQUIRES_ATTENTION', /consent/],
    ['no@example.org', { adUserDataConsent: 'DENIED' }, 'FAILED', /did not agree/],
    [null, { attribution: undefined }, 'REQUIRES_ATTENTION', /click ID/],
  ] as const;
  for (const [email, over, status, reason] of cases) {
    const { leadId, id } = await qualify(email as string, over);
    await runConversion(api.deps, id);
    expect(await conversionOf(leadId)).toMatchObject({ status, error: expect.stringMatching(reason) });
  }
  const demo = await newLead('invented@example.org');
  await api.db.lead.update({ where: { id: demo }, data: { isDemo: true, qualifiedAt: new Date() } });
  expect(await startConversion(api.deps, demo, 'QUALIFIED')).toBeNull();
  expect(manageApi.calls).toEqual([]);
});

test('problems are retried with growing delays, then a person decides', async () => {
  await admin('PUT', '/connectors/google-ads-data-manager/config', adsConfig({ maxAttempts: 2, retryDelayMinutes: 5 }));
  manageApi.calls.length = 0;
  const { leadId, id } = await qualify('retry@example.org');
  manageApi.ingest = { status: 503, body: {} };
  await runConversion(api.deps, id);
  expect(await conversionOf(leadId)).toMatchObject({ status: 'PENDING', attemptCount: 1 });
  await runConversion(api.deps, id, later(4));
  expect(manageApi.calls).toHaveLength(1);
  await runConversion(api.deps, id, later(6));
  expect(await conversionOf(leadId)).toMatchObject({ status: 'FAILED', attemptCount: 2 });

  expect((await priya('POST', `/conversions/${id}/retry`)).status).toBe(403);
  expect((await manager('POST', `/conversions/${id}/retry`)).status).toBe(403);
  expect((await admin('POST', `/conversions/${id}/retry`)).status).toBe(204);
  expect((await admin('POST', `/conversions/${id}/retry`)).status).toBe(409);
  manageApi.ingest = { status: 200, body: { requestId: 'req-2' } };
  await runConversion(api.deps, id, later(7));
  manageApi.status = {
    requestStatusPerDestination: [
      { requestStatus: 'FAILED', errorInfo: { errorCounts: [{ reason: 'PROCESSING_ERROR_REASON_EXPIRED_CLICK' }] } },
    ],
  };
  await runConversion(api.deps, id, later(60));
  expect(await conversionOf(leadId)).toMatchObject({
    status: 'FAILED',
    error: expect.stringMatching(/older than the conversion window/),
  });
});

test('test mode and a withdrawn access are never shown as success', async () => {
  await admin('PUT', '/connectors/google-ads-data-manager/config', adsConfig({ uploadMode: 'validate' }));
  manageApi.calls.length = 0;
  const { leadId, id } = await qualify('validate@example.org');
  await runConversion(api.deps, id);
  expect(manageApi.calls[0]?.json?.validateOnly).toBe(true);
  expect(await conversionOf(leadId)).toMatchObject({ status: 'REQUIRES_ATTENTION', requestId: null });

  manageApi.ingest = { status: 401, body: {} };
  const other = await qualify('withdrawn@example.org');
  await runConversion(api.deps, other.id);
  expect(await conversionOf(other.leadId)).toMatchObject({
    status: 'REQUIRES_ATTENTION',
    error: expect.stringMatching(/connected again/),
  });
  expect((await admin('GET', '/connectors/google-ads-data-manager')).body.connection.status).toBe('ERROR');
});

test('people see conversions only for leads they may open', async () => {
  const mine = await newLead('mine@example.org', { ownerId: await api.userId('priya') });
  const { leadId } = await qualify('other@example.org');
  expect((await priya('GET', '/conversions')).status).toBe(403);
  expect((await priya('GET', `/conversions?leadId=${mine}`)).status).toBe(200);
  expect((await priya('GET', `/conversions?leadId=${leadId}`)).status).toBe(404);
  const { body } = await manager('GET', '/conversions?status=FAILED');
  expect(body.data.length).toBeGreaterThan(0);
  expect(new Set(body.data.map((c: { status: string }) => c.status))).toEqual(new Set(['FAILED']));
});
