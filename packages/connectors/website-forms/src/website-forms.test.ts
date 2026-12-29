import { ProviderError, createHttp, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { toLead, websiteForms } from './index';

const KEY = 'k'.repeat(40);
const session: Session = { config: {}, secrets: { apiKey: KEY }, account: null, http: createHttp() };
const receive = (body: string, headers: Record<string, string> = {}) =>
  websiteForms.live.webhooks?.receive(session, {
    body: Buffer.from(body),
    url: '',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, ...headers },
  })[0];
const kindOf = (run: () => unknown) => {
  try {
    run();
    return 'accepted';
  } catch (error) {
    return error instanceof ProviderError ? error.kind : 'crashed';
  }
};
const answersOf = (input: Record<string, unknown>) =>
  Object.fromEntries(toLead(input).answers.map((a) => [a.question, a.answer]));

test('only the right key is accepted, and it is not kept', () => {
  expect(JSON.stringify(receive('{"name":"A"}'))).not.toContain(KEY);
  expect(kindOf(() => receive('{}', { 'x-api-key': '' }))).toBe('auth');
  expect(kindOf(() => receive('{}', { 'x-api-key': KEY + 'x' }))).toBe('auth');
  const { apiKey: _none, ...secrets } = session.secrets;
  expect(kindOf(() => websiteForms.live.webhooks?.verify?.({ ...session, secrets }, { 'x-api-key': '' }))).toBe('auth');
  expect(kindOf(() => websiteForms.live.webhooks?.verify?.(session, { authorization: `Bearer ${KEY}` }))).toBe(
    'accepted',
  );
});

test('only one object of fields is accepted', () => {
  for (const body of ['', '{"name":', '[]', 'null', '"text"']) expect(kindOf(() => receive(body))).toBe('rejected');
  expect(kindOf(() => receive('<a/>', { 'content-type': 'application/xml' }))).toBe('rejected');
  expect(
    receive('name=Ana&service=SEO&service=Design&phone=', { 'content-type': 'application/x-www-form-urlencoded' })
      ?.payload.values,
  ).toEqual({ name: 'Ana', service: ['SEO', 'Design'], phone: '' });
});

test('the number of fields is limited wherever they are', () => {
  const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`f${i}`, 'x']));
  for (const body of [many, { data: many }, { a: { b: many } }])
    expect(kindOf(() => receive(JSON.stringify(body)))).toBe('rejected');
  const name = 'n'.repeat(50_000);
  expect(Object.keys(answersOf({ [name]: { a: 1, b: 2 } })).join('').length).toBeLessThan(500);
});

test('an ID repeats within its own form only, and a blank one is no ID', () => {
  const idOf = (body: object, headers = {}) => receive(JSON.stringify(body), headers)?.externalId;
  expect(idOf({ submissionId: 1, formType: 'a' })).toBe(idOf({ submissionId: '1', formType: 'a' }));
  expect(idOf({ submissionId: 1, formType: 'a' })).not.toBe(idOf({ submissionId: 1, formType: 'b' }));
  for (const submissionId of ['', ' ', null, undefined, {}])
    expect(idOf({ submissionId })).not.toBe(idOf({ submissionId }));
  expect(idOf({}, { 'idempotency-key': 'x' })).toBe(idOf({}, { 'idempotency-key': 'x' }));
  expect(kindOf(() => receive(JSON.stringify({ submissionId: 'x'.repeat(201) })))).toBe('rejected');
});

test('usual names find their field however they are written, and nothing is lost', () => {
  for (const input of [
    { 'Full Name': 'Ana Silva', 'E-mail': 'ana@example.org', phone_number: '+351 1', Comments: 'Hi' },
    { data: { firstName: 'Ana', lastName: 'Silva', email: 'ana@example.org', mobile: '+351 1', message: 'Hi' } },
    {
      fields: [
        { name: 'name', value: 'Ana Silva' },
        { name: 'email', value: 'ana@example.org' },
      ],
      tel: '+351 1',
      message: 'Hi',
    },
  ])
    expect(toLead(input)).toMatchObject({
      fullName: 'Ana Silva',
      email: 'ana@example.org',
      phone: '+351 1',
      description: 'Hi',
      answers: [],
    });
  expect(
    toLead({
      formType: 'contact_us',
      source: 'Partner',
      utm: { source: 'google', medium: 'cpc' },
      utmTerm: 'crm',
      gclid: 'Case_1',
      landingPage: 'https://shop.example/a',
      referrer: 'not an address',
      campaign: { id: 77, name: 'Spring' },
      consent: { adUserData: true, adPersonalization: 'maybe' },
      submittedAt: '2026-05-01T10:00:00Z',
      budget: 5000,
      services: ['SEO', '', 'Design'],
      address: { city: 'Porto' },
    }),
  ).toMatchObject({
    form: 'contact_us',
    sourceName: 'Partner',
    visit: {
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_term: 'crm',
      gclid: 'Case_1',
      landing_page: 'https://shop.example/a',
      referrer: null,
    },
    campaign: { externalId: '77', name: 'Spring' },
    consent: { adUserData: true, adPersonalization: undefined },
    submittedAt: new Date('2026-05-01T10:00:00Z'),
  });
  expect(
    answersOf({ budget: 5000, services: ['SEO', '', 'Design'], address: { city: 'Porto' }, referrer: 'a friend' }),
  ).toEqual({ Budget: '5000', Services: 'SEO, Design', 'Address city': 'Porto', Referrer: 'a friend' });
  // The first value fills the field and the other stays readable. A long one is shortened and kept whole.
  expect(answersOf({ email: 'a@example.org', workEmail: 'b@example.org' })).toEqual({ 'Work email': 'b@example.org' });
  expect(answersOf({ phone: '1'.repeat(60) })).toEqual({ Phone: '1'.repeat(60) });
  expect(answersOf({ submittedAt: '01/02/2026' })).toEqual({ 'Submitted at': '01/02/2026' });
});

test('blank, null, missing and strange values are never an error', () => {
  const nothing = {
    fullName: null,
    email: null,
    phone: null,
    description: null,
    form: null,
    answers: [],
    campaign: null,
  };
  expect(toLead({})).toMatchObject(nothing);
  expect(
    toLead({ name: '', email: null, phone: '  ', message: [], utm: {}, campaign: { id: null }, x: [null, ''] }),
  ).toMatchObject(nothing);
  const event = receive('{"name":"A\\u0000na","note":"\\ud83d","\\u0000k":1}');
  expect(JSON.stringify(event)).not.toMatch(/\\u0000|\\ud83d/);
  expect(kindOf(() => receive(`{"deep":${'['.repeat(40_000)}${']'.repeat(40_000)}}`))).toBe('accepted');
});
