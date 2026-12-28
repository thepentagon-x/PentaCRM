import { ProviderError, createHttp, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { googleAdsLeadForms, toLead } from './index';

const KEY = 'a-long-random-webhook-key';
const session: Session = { config: {}, secrets: { googleKey: KEY }, account: null, http: createHttp() };
const receive = (body: string) =>
  googleAdsLeadForms.live.webhooks?.receive(session, { body: Buffer.from(body), url: '', headers: {} }) ?? [];
const kindOf = (run: () => unknown) => {
  try {
    run();
    return 'accepted';
  } catch (error) {
    return error instanceof ProviderError ? error.kind : 'crashed';
  }
};

test('only requests with the key are accepted, and the key is not kept', () => {
  const lead = { lead_id: 'L1', google_key: KEY, is_test: true, something_new: { a: 1 } };
  const [event] = receive(JSON.stringify(lead));
  expect(event).toMatchObject({ externalId: 'L1', isTest: true });
  expect(JSON.stringify(event)).not.toContain(KEY);
  for (const google_key of [undefined, '', 'wrong', KEY + 'x', 7])
    expect(kindOf(() => receive(JSON.stringify({ ...lead, google_key })))).toBe('auth');
  expect(kindOf(() => receive('not json'))).toBe('rejected');
  expect(kindOf(() => receive('null'))).toBe('auth');
  expect(kindOf(() => receive(JSON.stringify({ google_key: KEY })))).toBe('rejected');
});

test('answers find their field, the rest is kept, and long IDs keep every digit', () => {
  const [event] = receive(
    `{"lead_id":"L2","google_key":"${KEY}","campaign_id":9223372036854775807,"adgroup_id":5,"gcl_id":"Click",
      "lead_submit_time":"2026-05-01T10:00:00Z","user_column_data":[
      {"column_id":"FIRST_NAME","string_value":"Ana"},{"column_id":"LAST_NAME","string_value":"Silva"},
      {"column_id":"EMAIL","string_value":"ana@example.org"},{"column_id":"WORK_EMAIL","string_value":"ana@work.example"},
      {"column_id":"CITY","string_value":"Lisbon"},{"column_id":"q1","column_name":"Budget?","string_value":"10k"}]}`,
  );
  expect(toLead(event?.payload)).toEqual({
    fullName: 'Ana Silva',
    email: 'ana@example.org',
    phone: null,
    company: null,
    jobTitle: null,
    answers: [
      { key: 'WORK_EMAIL', question: 'Work email', answer: 'ana@work.example' },
      { key: 'CITY', question: 'City', answer: 'Lisbon' },
      { key: 'q1', question: 'Budget?', answer: '10k' },
    ],
    submittedAt: new Date('2026-05-01T10:00:00Z'),
    source: 'google_lead_form',
    adPlatform: 'google_ads',
    campaign: { externalId: '9223372036854775807', name: null },
    adGroup: '5',
    touch: { gclid: 'Click', googleLeadId: 'L2' },
  });
});
