import {
  closeStaleCalls,
  processWebhookEvent,
  sendQueuedMessage,
  startQueuedCall,
  syncConnection,
} from '@pentacrm/application';
import { hmac } from '@pentacrm/connector-sdk';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let priya: Client;
let tom: Client;

/** Answers as Meta and Twilio would. */
const outside = {
  calls: [] as { url: URL; init: RequestInit }[],
  answers: {} as Record<string, () => Response>,
};
beforeAll(async () => {
  api = await startApi();
  [admin, priya, tom] = await Promise.all([api.as('admin'), api.as('priya'), api.as('tom')]);
});
afterAll(() => api.stop());
beforeEach(() => {
  outside.calls.length = 0;
  outside.answers = {};
  api.outside.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    outside.calls.push({ url, init });
    const match = Object.entries(outside.answers).find(([path]) => url.pathname.endsWith(path));
    if (match) return match[1]();
    if (url.pathname.endsWith('/subscribed_apps')) return Response.json({ success: true });
    if (url.pathname.endsWith('/1112223334'))
      return Response.json({ display_phone_number: '+1 202-555-0100', verified_name: 'Shop' });
    if (url.pathname.endsWith('/5556667778')) return Response.json({ name: 'Shop page', access_token: 'page-token' });
    if (url.pathname.endsWith(`/${ACCOUNT}.json`)) return Response.json({ friendly_name: 'Shop', status: 'active' });
    throw new Error(`Unexpected request to ${url.pathname}`);
  };
});

const SECRETS = { apiToken: 'meta-token', appSecret: 'app-secret', verifyToken: 'our-long-verify-token' };
const ACCOUNT = `AC${'0'.repeat(32)}`;
const post = (key: string, body: string, headers: Record<string, string>, query = '') =>
  api.send({
    method: 'POST',
    url: `/api/v1/webhooks/${key}${query}`,
    payload: body,
    headers: { 'x-pentacrm': '', 'content-type': 'application/json', ...headers },
  });
const fromMeta = (key: string, body: object) => {
  const text = JSON.stringify(body);
  return post(key, text, { 'x-hub-signature-256': `sha256=${hmac('sha256', 'app-secret', text).digest('hex')}` });
};
const whatsapp = (value: object) =>
  fromMeta('whatsapp-business', {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1112223334' }, ...value } }] }],
  });
const fromTwilio = (values: Record<string, string>, query = '') => {
  const form = new URLSearchParams({ AccountSid: ACCOUNT, ...values });
  const url = `http://localhost:3100/api/v1/webhooks/telephony${query}`;
  const signed =
    url +
    [...form]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flat()
      .join('');
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    'x-twilio-signature': hmac('sha1', 'twilio-token', signed).digest('base64'),
  };
  return post('telephony', form.toString(), headers, query);
};
const processAll = async () => {
  const waiting = await api.db.webhookEvent.findMany({ where: { status: 'RECEIVED' }, orderBy: { id: 'asc' } });
  await Promise.all(waiting.map((e) => processWebhookEvent(api.deps, e.id, true)));
};
const text = (id: string, from: string | null, body: string, over: object = {}) => ({
  contacts: [{ profile: { name: 'Wanda Writes' }, ...(from ? { wa_id: from } : {}), user_id: 'US.1' }],
  messages: [
    {
      id,
      ...(from ? { from } : {}),
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: 'text',
      text: { body },
      ...over,
    },
  ],
});
const newLead = async (phone: string, ownerKey: 'priya' | 'tom' = 'priya') => {
  const { body, status } = await admin('POST', '/leads', {
    fullName: `Person ${phone}`,
    phone,
    ownerId: await api.userId(ownerKey),
  });
  expect(status, JSON.stringify(body)).toBe(201);
  return body.id as string;
};

test('in demo mode messages and calls are simulated and say so', async () => {
  const id = await newLead('+16505550001');
  expect((await priya('GET', `/messages?leadId=${id}`)).body).toEqual({
    data: [],
    state: 'DEMO',
    mayWriteFreely: false,
  });
  expect((await priya('POST', '/messages', { leadId: id, body: 'Hi' })).status).toBe(409);
  const template = { name: 'demo_follow_up', language: 'en_US', values: ['Ana'] };
  expect((await priya('POST', '/messages', { leadId: id, template: { ...template, values: [] } })).status).toBe(400);
  const sent = await priya('POST', '/messages', { leadId: id, template });
  expect(sent.body.body).toBe('Hi Ana, is now a good time to talk?');
  await sendQueuedMessage(api.deps, sent.body.id, false);

  expect((await priya('POST', '/calls/start', { leadId: id })).body.error.message).toMatch(/profile/);
  expect((await priya('PATCH', '/auth/me', { phone: '12' })).status).toBe(400);
  expect((await priya('PATCH', '/auth/me', { phone: '(202) 555-0111' })).body.phone).toBe('+12025550111');
  const call = await priya('POST', '/calls/start', { leadId: id });
  await startQueuedCall(api.deps, call.body.id);
  expect((await priya('GET', `/calls?leadId=${id}`)).body.data[0]).toMatchObject({
    provider: 'demo',
    status: 'COMPLETED',
    recordingUrl: null,
  });
  expect((await whatsapp({})).status).toBe(404);
  expect(outside.calls).toEqual([]);
});

// ───────────── WhatsApp ─────────────

test('WhatsApp connects with a signed webhook that proves it is ours', async () => {
  const config = { phoneNumberId: '1112223334', businessAccountId: '9998887776' };
  const short = await admin('PUT', '/connectors/whatsapp-business/config', {
    config,
    secrets: { ...SECRETS, verifyToken: 'short' },
  });
  expect(short.body.error.details.fields).toEqual({ verifyToken: 'Use at least 16 characters' });
  const saved = await admin('PUT', '/connectors/whatsapp-business/config', { config, secrets: SECRETS });
  expect(saved.body.connection).toMatchObject({ status: 'CONNECTED', accountLabel: 'Shop, +1 202-555-0100' });
  expect(JSON.stringify(saved.body)).not.toContain('meta-token');

  const ask = (token: string) =>
    api.send({
      method: 'GET',
      url: `/api/v1/webhooks/whatsapp-business?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4711`,
    });
  const answer = await ask('our-long-verify-token');
  expect([answer.status, answer.res.body]).toEqual([200, '4711']);
  expect(answer.res.headers['content-type']).toContain('text/plain');
  expect((await ask('guess')).status).toBe(403);
  const forged = await post('whatsapp-business', '{}', { 'x-hub-signature-256': 'sha256=0' });
  expect(forged.status).toBe(403);
});

test('two first messages from a new person make one lead and tell nobody else', async () => {
  await whatsapp(text('wamid.1', '16505550002', 'Hello'));
  await whatsapp(text('wamid.2', '16505550002', 'Anyone there?'));
  await whatsapp(text('wamid.1', '16505550002', 'Hello'));
  await processAll();
  const leads = await api.db.lead.findMany({
    where: { phoneNormalized: '+16505550002' },
    include: { messages: true, source: true },
  });
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({ fullName: 'Wanda Writes', source: { key: 'whatsapp' }, isDemo: false });
  expect(leads[0]?.messages).toHaveLength(2);
  // Sales see only their own leads, so nobody's messages leak through the list.
  expect((await tom('GET', `/messages?leadId=${leads[0]?.id}`)).status).toBe(404);

  // The same person hides their number from now on.
  await whatsapp(text('wamid.3', null, 'It is me', { from_user_id: 'US.1' }));
  await processAll();
  // Their ID was not known until they wrote with it, so this is a lead of its own rather than a wrong guess.
  expect(await api.db.message.count({ where: { externalId: 'wamid.3' } })).toBe(1);
});

test('someone known is recognised after hiding their number, and the owner is told', async () => {
  const id = await newLead('+16505550003');
  const contacts = [{ profile: { name: 'K' }, wa_id: '16505550003', user_id: 'US.3' }];
  await whatsapp({ ...text('wamid.k1', '16505550003', 'Hi', { from_user_id: 'US.3' }), contacts });
  await processAll();
  await whatsapp(text('wamid.k2', null, 'Still me', { from_user_id: 'US.3' }));
  await processAll();
  const { data, mayWriteFreely, state } = (await priya('GET', `/messages?leadId=${id}`)).body;
  expect(data.map((m: { body: string }) => m.body).sort()).toEqual(['Hi', 'Still me']);
  expect([mayWriteFreely, state]).toEqual([true, 'CONNECTED']);
  const told = await api.db.notification.findMany({
    where: { type: 'message.received', link: `/messages?lead=${id}` },
  });
  expect(told).toHaveLength(2);
  expect(JSON.stringify(told)).not.toContain('Still me');
});

test('a message is sent once, and its status only moves forward', async () => {
  const id = await newLead('+16505550004');
  await whatsapp(text('wamid.q', '16505550004', 'Question', { from_user_id: 'US.4' }));
  await processAll();
  outside.answers['/1112223334/messages'] = () => Response.json({ error: { code: 2 } }, { status: 500 });
  const { body: message } = await priya('POST', '/messages', { leadId: id, body: 'Answer' });
  await expect(sendQueuedMessage(api.deps, message.id, false)).rejects.toThrow();
  const now = () => api.db.message.findUniqueOrThrow({ where: { id: message.id } });
  expect((await now()).status).toBe('QUEUED');

  // It had arrived all the same: the delivery report names our message.
  const report = (status: string) => ({
    statuses: [{ id: 'wamid.out', status, biz_opaque_callback_data: message.id }],
  });
  await whatsapp(report('read'));
  await processAll();
  await whatsapp(report('delivered'));
  await processAll();
  outside.calls.length = 0;
  await sendQueuedMessage(api.deps, message.id, true);
  expect(outside.calls).toEqual([]);
  expect(await now()).toMatchObject({ status: 'READ', externalId: 'wamid.out' });
});

test('a refused message says why and tells the owner', async () => {
  const id = await newLead('+16505550005');
  await whatsapp(text('wamid.r', '16505550005', 'Question', { from_user_id: 'US.5' }));
  await processAll();
  outside.answers['/1112223334/messages'] = () => Response.json({ error: { code: 131026 } }, { status: 400 });
  const { body: message } = await priya('POST', '/messages', { leadId: id, body: 'Answer' });
  await expect(sendQueuedMessage(api.deps, message.id, false)).rejects.toThrow();
  expect((await priya('GET', `/messages?leadId=${id}`)).body.data.at(-1)).toMatchObject({
    status: 'FAILED',
    error: expect.stringMatching(/may not use WhatsApp/),
  });
  expect(await api.db.notification.count({ where: { type: 'message.failed' } })).toBe(1);
  expect((await tom('POST', '/messages', { leadId: id, body: 'x' })).status).toBe(404);
});

// ───────────── Calls ─────────────

test('a call from the CRM ends the way the customer’s side ended', async () => {
  const saved = await admin('PUT', '/connectors/telephony/config', {
    config: { accountSid: ACCOUNT, phoneNumber: '+12025550100', recordCalls: true },
    secrets: { authToken: 'twilio-token' },
  });
  expect(saved.body.connection.status, JSON.stringify(saved.body)).toBe('CONNECTED');
  const leadId = await newLead('+16505550006');
  outside.answers['/Calls.json'] = () => Response.json({ sid: 'CA1' }, { status: 201 });
  expect((await tom('POST', '/calls/start', { leadId })).status).toBe(404);
  const { body: call } = await priya('POST', '/calls/start', { leadId });
  await Promise.all([startQueuedCall(api.deps, call.id), startQueuedCall(api.deps, call.id)]);
  expect(outside.calls.filter((c) => c.url.pathname.endsWith('/Calls.json'))).toHaveLength(1);

  const ref = `?ref=${call.id}`;
  const customer = { CallSid: 'CA2', ParentCallSid: 'CA1', Direction: 'outbound-dial' };
  await fromTwilio({ ...customer, CallStatus: 'no-answer', CallDuration: '0' }, ref);
  await fromTwilio({ CallSid: 'CA1', Direction: 'outbound-api', CallStatus: 'completed', CallDuration: '31' }, ref);
  await processAll();
  const RecordingSid = `RE${'a'.repeat(32)}`;
  await fromTwilio({ CallSid: 'CA1', RecordingSid, RecordingStatus: 'completed' }, ref);
  await processAll();
  const [logged] = (await priya('GET', `/calls?leadId=${leadId}`)).body.data;
  expect(logged).toMatchObject({
    status: 'NO_ANSWER',
    durationSec: 0,
    recordingUrl: `/api/v1/calls/${call.id}/recording`,
  });

  outside.answers[`${RecordingSid}.mp3`] = () => new Response('mp3');
  const heard = await priya('GET', `/calls/${call.id}/recording`);
  expect([heard.status, heard.res.body, heard.res.headers['content-type']]).toEqual([200, 'mp3', 'audio/mpeg']);
  expect((await tom('GET', `/calls/${call.id}/recording`)).status).toBe(404);
});

test('a call that cannot be started is not tried twice, and the caller learns why', async () => {
  const leadId = await newLead('+16505550007');
  outside.answers['/Calls.json'] = () => Response.json({ code: 21215 }, { status: 400 });
  const { body: call } = await priya('POST', '/calls/start', { leadId });
  await startQueuedCall(api.deps, call.id);
  await startQueuedCall(api.deps, call.id);
  expect(outside.calls).toHaveLength(1);
  expect((await priya('GET', `/calls?leadId=${leadId}`)).body.data[0]).toMatchObject({
    status: 'FAILED',
    summary: expect.stringMatching(/not allowed to call this country/),
  });
  const { body: lost } = await priya('POST', '/calls/start', { leadId });
  await closeStaleCalls(api.deps, new Date(Date.now() + 7 * 3_600_000));
  expect((await api.db.callLog.findUniqueOrThrow({ where: { id: lost.id } })).status).toBe('FAILED');
});

test('incoming calls are logged once, whether by webhook or by sync', async () => {
  const leadId = await newLead('+16505550008');
  const incoming = { Direction: 'inbound', To: '+12025550100', CallDuration: '0', CallStatus: 'no-answer' };
  await fromTwilio({ ...incoming, CallSid: 'CA-in', From: '+16505550008' });
  await fromTwilio({ ...incoming, CallSid: 'CA-new', From: '+16505550009' });
  await fromTwilio({ ...incoming, CallSid: 'CA-hidden', From: 'anonymous' });
  const row = { parent_call_sid: null, direction: 'inbound', to: '+12025550100', status: 'no-answer', duration: '0' };
  outside.answers['/Calls.json'] = () =>
    Response.json({
      calls: [
        { ...row, sid: 'CA-in', from: '+16505550008', start_time: null },
        { ...row, sid: 'CA-missed', from: '+16505550008', start_time: null },
      ],
    });
  const connection = await api.db.connectorConnection.findFirstOrThrow({ where: { connectorKey: 'telephony' } });
  await syncConnection(api.deps, connection.id);
  await processAll();
  expect(await api.db.callLog.count({ where: { leadId } })).toBe(2);
  expect(await api.db.notification.count({ where: { type: 'call.missed', link: `/leads/${leadId}` } })).toBe(2);
  expect(
    await api.db.lead.findFirst({ where: { phoneNormalized: '+16505550009' }, include: { source: true } }),
  ).toMatchObject({ source: { key: 'phone' } });
  expect(await api.db.webhookEvent.count({ where: { status: 'FAILED' } })).toBe(0);
});

test('adding a lead with a customer’s number does not take over their messages or calls', async () => {
  const mine = await newLead('+16505550020');
  await whatsapp(text('wamid.own1', '16505550020', 'For Priya', { from_user_id: 'US.20' }));
  await processAll();
  const copy = await tom('POST', '/leads', { fullName: 'Copy', phone: '+16505550020', allowDuplicate: true });
  expect(copy.status).toBe(201);
  // Neither calls written down by hand nor calls and messages to the number prove whose customer it is.
  const inAnHour = new Date(Date.now() + 3_600_000).toISOString();
  const byHand = { leadId: copy.body.id, direction: 'INBOUND', status: 'COMPLETED', phoneNumber: '+16505550020' };
  expect((await tom('POST', '/calls', { ...byHand, durationSec: 5, startedAt: inAnHour })).status).toBe(400);
  expect((await tom('POST', '/calls', { ...byHand, durationSec: 5 })).status).toBe(201);
  await tom('PATCH', '/auth/me', { phone: '(202) 555-0112' });
  expect((await tom('POST', '/calls/start', { leadId: copy.body.id })).status).toBe(202);
  await whatsapp(text('wamid.own2', '16505550020', 'Private', { from_user_id: 'US.20' }));
  await fromTwilio({
    CallSid: 'CA-own',
    Direction: 'inbound',
    From: '+16505550020',
    To: '+12025550100',
    CallStatus: 'completed',
    CallDuration: '9',
  });
  await processAll();
  expect(await api.db.message.count({ where: { leadId: mine } })).toBe(2);
  expect(await api.db.callLog.count({ where: { leadId: mine } })).toBe(1);
  expect(await api.db.message.count({ where: { leadId: copy.body.id } })).toBe(0);
});

test('a shared contact or deal does not reveal a colleague’s calls or lead', async () => {
  const contact = await api.db.contact.create({ data: { fullName: 'Shared' } });
  const leadId = await newLead('+16505550021');
  await api.db.lead.update({ where: { id: leadId }, data: { contactId: contact.id } });
  await fromTwilio({
    CallSid: 'CA-shared',
    Direction: 'inbound',
    From: '+16505550021',
    To: '+12025550100',
    CallStatus: 'no-answer',
  });
  await processAll();
  const stage = await api.db.dealStage.findFirstOrThrow({ orderBy: { position: 'asc' } });
  const deal = await api.db.deal.create({
    data: {
      name: 'Tom’s deal',
      stageId: stage.id,
      currency: 'USD',
      ownerId: await api.userId('tom'),
      leadId,
      contactId: contact.id,
    },
  });
  expect((await tom('GET', `/calls?contactId=${contact.id}`)).body.data).toEqual([]);
  expect(JSON.stringify((await tom('GET', `/activities?contactId=${contact.id}`)).body)).not.toContain('missed a call');
  await tom('PATCH', '/auth/me', { phone: '(202) 555-0112' });
  const refused = await tom('POST', '/calls/start', { dealId: deal.id });
  expect([refused.status, refused.body.error.message]).toEqual([400, 'This record has no valid phone number']);
  await api.db.contact.update({ where: { id: contact.id }, data: { phoneNormalized: '+16505550022' } });
  expect((await tom('POST', '/calls/start', { dealId: deal.id })).status).toBe(202);
});

// ───────────── Meta lead ads ─────────────

test('a Meta lead fills the fields an admin chose, once', async () => {
  const saved = await admin('PUT', '/connectors/meta-lead-ads/config', {
    config: { pageId: '5556667778' },
    secrets: SECRETS,
  });
  expect(saved.body.connection).toMatchObject({ status: 'CONNECTED', accountLabel: 'Shop page' });
  const questions = [
    { key: 'full_name', type: 'FULL_NAME' },
    { key: 'your_firm', label: 'Your firm?', type: 'CUSTOM' },
  ];
  outside.answers['/leadgen_forms'] = () =>
    Response.json({ data: [{ id: 41, name: 'Checklist', status: 'ACTIVE', questions }] });
  expect((await priya('GET', '/connectors/meta-lead-ads/forms')).status).toBe(403);
  const { body: forms } = await admin('GET', '/connectors/meta-lead-ads/forms');
  expect(forms.data[0].questions.map((q: { isKnown: boolean }) => q.isKnown)).toEqual([true, false]);
  const map = (mapping: object, client = admin) => client('PUT', '/connectors/meta-lead-ads/mapping', { mapping });
  expect((await map({ your_firm: 'ownerId' })).status).toBe(400);
  expect((await map({ your_firm: 'company' }, priya)).status).toBe(403);
  expect((await map({ your_firm: 'company', gone: 'fullName' })).status).toBe(204);

  const lead = {
    id: '700',
    campaign_id: '88',
    campaign_name: 'Spring',
    field_data: [
      { name: 'full_name', values: ['Mia Meta'] },
      { name: 'email', values: ['mia@example.org'] },
      { name: 'your_firm', values: ['Mia Ltd'] },
      { name: 'budget', values: ['High'] },
    ],
  };
  outside.answers['/700'] = () => Response.json(lead);
  outside.answers['/41/leads'] = () => Response.json({ data: [lead] });
  const change = { field: 'leadgen', value: { leadgen_id: 700, page_id: 5556667778 } };
  await fromMeta('meta-lead-ads', { object: 'page', entry: [{ changes: [change] }] });
  const connection = await api.db.connectorConnection.findFirstOrThrow({ where: { connectorKey: 'meta-lead-ads' } });
  await syncConnection(api.deps, connection.id);
  await processAll();
  const made = await api.db.lead.findMany({
    where: { emailNormalized: 'mia@example.org' },
    include: { campaign: true, source: true },
  });
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({
    company: 'Mia Ltd',
    description: 'budget: High',
    source: { key: 'meta_lead_ads' },
    campaign: { name: 'Spring', platform: 'meta_ads' },
  });
});
