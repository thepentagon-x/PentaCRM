import { createHttp, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { read, signatureOf, telephony } from './index';

const { live } = telephony;
const ACCOUNT = `AC${'0'.repeat(32)}`;
const sessionWith = (answer: (url: URL) => Response) => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const session: Session = {
    config: { accountSid: ACCOUNT, phoneNumber: '+12025550100', recordCalls: true, ignoreUnknown: false },
    secrets: { authToken: '12345' },
    account: null,
    http: createHttp(async (input, init = {}) => {
      calls.push({ url: new URL(String(input)), init });
      return answer(new URL(String(input)));
    }),
  };
  return { session, calls };
};
const none = () => sessionWith(() => Response.json({}, { status: 500 })).session;
const request = (values: Record<string, string>, url = 'https://crm.example/api/v1/webhooks/telephony') => {
  const form = new URLSearchParams({ AccountSid: ACCOUNT, ...values });
  const headers = { 'x-twilio-signature': signatureOf('12345', url, form) };
  return { url, body: Buffer.from(form.toString()), headers };
};

test('the signature matches Twilio’s own example', () => {
  const form = new URLSearchParams({
    To: '+18005551212',
    From: '+14158675309',
    Digits: '1234',
    Caller: '+14158675309',
    CallSid: 'CA1234567890ABCDE',
  });
  expect(signatureOf('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', form)).toBe(
    'RSOYDt4T1cUTdK1PDd93/VVr8B8=',
  );
});

test('only signed reports of this account are taken', () => {
  const good = request({ CallSid: 'CA1', CallStatus: 'completed' });
  expect(live.webhooks?.receive(none(), good)).toHaveLength(1);
  const refused = [
    { ...good, body: Buffer.concat([good.body, Buffer.from('&From=%2B1')]) },
    { ...good, url: `${good.url}?ref=other` },
    { ...good, headers: {} },
    request({ CallSid: 'CA1', CallStatus: 'completed', AccountSid: 'AC-other' }),
  ];
  for (const bad of refused) expect(() => live.webhooks?.receive(none(), bad)).toThrow();
  expect(() => live.webhooks?.receive({ ...none(), secrets: {} }, good)).toThrow(/signature/);
});

test('a report says whose side it is about', () => {
  const one = (values: Record<string, string>, url?: string) =>
    read(live.webhooks?.receive(none(), request(values, url))[0]?.payload);
  const incoming = {
    CallSid: 'CA1',
    CallStatus: 'completed',
    Direction: 'inbound',
    From: '+16505551234',
    To: '+12025550100',
    CallDuration: '60',
    Timestamp: 'Fri, 01 May 2026 10:01:00 +0000',
  };
  expect(one(incoming)).toMatchObject({
    direction: 'INBOUND',
    from: '+16505551234',
    status: 'COMPLETED',
    durationSec: 60,
    startedAt: new Date('2026-05-01T10:00:00Z'),
    isIndirect: false,
  });
  const ref = 'https://crm.example/api/v1/webhooks/telephony?ref=our-call';
  expect(one({ CallSid: 'CA2', CallStatus: 'completed', Direction: 'outbound-api' }, ref)).toMatchObject({
    id: 'CA2',
    reference: 'our-call',
    isIndirect: true,
  });
  const customer = { CallSid: 'CA3', ParentCallSid: 'CA2', CallStatus: 'no-answer', Direction: 'outbound-dial' };
  expect(one(customer, ref)).toMatchObject({ id: 'CA2', status: 'NO_ANSWER', isIndirect: false });
  const RecordingSid = `RE${'a'.repeat(32)}`;
  expect(one({ CallSid: 'CA2', RecordingSid, RecordingStatus: 'completed' }, ref)).toMatchObject({
    status: null,
    recordingId: RecordingSid,
  });
  expect(one({ ...incoming, From: 'anonymous' }).from).toBeNull();
});

test('a call rings the colleague first and shows the business number', async () => {
  const { session, calls } = sessionWith(() => Response.json({ sid: 'CA9' }, { status: 201 }));
  const call = {
    reference: 'our-call',
    agentNumber: '+1999',
    customerNumber: '+1"><Hangup/>',
    webhookUrl: 'https://c/w',
  };
  expect(await live.calls?.start(session, call)).toEqual({ id: 'CA9', status: 'RINGING' });
  const form = new URLSearchParams(String(calls[0]?.init.body));
  expect([form.get('To'), form.get('From')]).toEqual(['+1999', '+12025550100']);
  expect(form.get('StatusCallback')).toBe('https://c/w?ref=our-call');
  expect(form.get('Twiml')).toContain('callerId="+12025550100" record="record-from-answer-dual"');
  expect(form.get('Twiml')).not.toContain('<Hangup/>');
});

test('a sync reads ended calls and never leaves Twilio', async () => {
  const row = { parent_call_sid: null, direction: 'inbound', from: '+16505551234', to: '+1', duration: '5' };
  const page = (next: string | null) => ({
    calls: [
      { ...row, sid: 'CA1', status: 'completed', start_time: 'Fri, 01 May 2026 10:00:00 +0000' },
      { ...row, sid: 'CA2', status: 'ringing', start_time: null },
    ],
    next_page_uri: next,
  });
  const good = sessionWith(() => Response.json(page('/2010-04-01/next')));
  const first = await live.events?.fetch(good.session, null);
  // The same ID as the webhook gives this call, so it is stored once.
  expect(first?.events.map((e) => e.externalId)).toEqual(['CA1:completed']);
  expect(first?.hasMore).toBe(true);
  const bad = sessionWith(() => Response.json(page('https://evil.example/')));
  const { cursor } = (await live.events?.fetch(bad.session, null)) ?? { cursor: null };
  await expect(live.events?.fetch(bad.session, cursor)).rejects.toThrow();
  expect(bad.calls).toHaveLength(1);
});

test('a recording is returned as the file it is', async () => {
  const { session } = sessionWith(() => new Response('mp3-bytes'));
  expect(String(await live.calls?.readRecording(session, `RE${'a'.repeat(32)}`))).toBe('mp3-bytes');
  await expect(live.calls?.readRecording(session, '../Calls')).rejects.toThrow();
});
