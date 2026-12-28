import { createHttp, hmac, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { read, whatsappBusiness } from './index';

const { live } = whatsappBusiness;
const sessionWith = (answer: () => [number, unknown]) => {
  const calls: { url: URL; json: unknown }[] = [];
  const session: Session = {
    config: { phoneNumberId: '106540352242922', businessAccountId: '102290129340398' },
    secrets: { apiToken: 'token', appSecret: 'app-secret' },
    account: null,
    http: createHttp(async (input, init) => {
      calls.push({ url: new URL(String(input)), json: init?.body ? JSON.parse(String(init.body)) : null });
      const [status, body] = answer();
      return Response.json(body, { status });
    }),
  };
  return { session, calls };
};
// Shapes from Meta's documentation.
const delivery = (value: object, phone = '106540352242922') => {
  const metadata = { display_phone_number: '15550783881', phone_number_id: phone };
  const change = { field: 'messages', value: { messaging_product: 'whatsapp', metadata, ...value } };
  const body = { object: 'whatsapp_business_account', entry: [{ id: '102290129340398', changes: [change] }] };
  const bytes = Buffer.from(JSON.stringify(body));
  return {
    url: '',
    body: bytes,
    headers: { 'x-hub-signature-256': `sha256=${hmac('sha256', 'app-secret', bytes).digest('hex')}` },
  };
};
const receive = (request: ReturnType<typeof delivery>) =>
  live.webhooks?.receive(sessionWith(() => [500, {}]).session, request) ?? [];
const contacts = [{ profile: { name: 'Sheena Nelson' }, wa_id: '16505551234', user_id: 'US.1349' }];
const text = {
  from: '16505551234',
  from_user_id: 'US.1349',
  id: 'wamid.A',
  timestamp: '1749416383',
  type: 'text',
  text: { body: 'Does it come in another color?' },
};

test('messages and delivery reports are read', () => {
  const [event] = receive(delivery({ contacts, messages: [text] }));
  expect(event?.externalId).toBe('wamid.A');
  expect(read(event?.payload)).toEqual({
    kind: 'message',
    id: 'wamid.A',
    from: '+16505551234',
    userId: 'US.1349',
    name: 'Sheena Nelson',
    body: 'Does it come in another color?',
    sentAt: new Date('2025-06-08T20:59:43Z'),
    ad: null,
  });
  const failed = { id: 'wamid.B', status: 'failed', biz_opaque_callback_data: 'ours', errors: [{ code: 131047 }] };
  const reports = receive(
    delivery({ statuses: [{ id: 'wamid.B', status: 'read' }, failed, { id: 'x', status: 'new' }] }),
  );
  expect(reports.map((e) => e.externalId)).toEqual(['wamid.B:read', 'wamid.B:failed']);
  expect(read(reports[1]?.payload)).toMatchObject({
    status: 'FAILED',
    reference: 'ours',
    error: expect.stringMatching(/template/),
  });
});

test('a hidden number, a photo and an ad are understood', () => {
  const { from: _from, text: _text, ...hidden } = text;
  const photo = { ...hidden, type: 'image', image: { caption: 'This one' }, referral: { source_id: '77' } };
  expect(read(receive(delivery({ contacts, messages: [photo] }))[0]?.payload)).toMatchObject({
    from: null,
    userId: 'US.1349',
    name: 'Sheena Nelson',
    body: '[Image, open WhatsApp to see it] This one',
    ad: { platform: 'meta_ads', id: '77' },
  });
});

test('events of another number and unsigned ones are not taken', () => {
  expect(receive(delivery({ messages: [text] }, '999'))).toEqual([]);
  const request = delivery({ messages: [text] });
  expect(() => receive({ ...request, body: Buffer.concat([request.body, Buffer.from(' ')]) })).toThrow(/signature/);
});

test('text and templates are sent in the documented form', async () => {
  const { session, calls } = sessionWith(() => [200, { messages: [{ id: 'wamid.NEW' }] }]);
  const base = { reference: 'ours', to: '+1 650 555 1234', body: 'Hello' };
  expect(await live.messages?.send(session, { ...base, template: null })).toEqual({ id: 'wamid.NEW' });
  const values = [
    { name: '1', value: 'Ana' },
    { name: 'day', value: 'Monday' },
  ];
  await live.messages?.send(session, { ...base, template: { name: 'hi', language: 'en_US', values } });
  expect(calls[0]?.url.pathname).toBe('/v27.0/106540352242922/messages');
  expect(calls[0]?.json).toMatchObject({
    to: '16505551234',
    type: 'text',
    text: { body: 'Hello' },
    biz_opaque_callback_data: 'ours',
  });
  expect(calls[1]?.json).toMatchObject({
    type: 'template',
    template: {
      language: { code: 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Ana' },
            { type: 'text', text: 'Monday', parameter_name: 'day' },
          ],
        },
      ],
    },
  });
});

test('only approved templates that need text alone are offered', async () => {
  const body = (value: string) => ({ type: 'BODY', text: value });
  const data = [
    { name: 'good', language: 'en', status: 'APPROVED', components: [body('Hi {{1}}, see you {{2}}. {{1}}!')] },
    { name: 'waiting', language: 'en', status: 'PENDING', components: [body('x')] },
    { name: 'photo', language: 'en', status: 'APPROVED', components: [{ type: 'HEADER', format: 'IMAGE' }, body('x')] },
  ];
  const { session } = sessionWith(() => [200, { data }]);
  const found = await live.messages?.templates(session);
  expect(found?.map((t) => [t.name, t.variables])).toEqual([['good', ['1', '2']]]);
});
