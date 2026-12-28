import { createHttp, hmac, type EventPage, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { metaLeadAds } from './index';

const { live } = metaLeadAds;
type Answer = (url: URL, init: RequestInit) => [status: number, body: unknown];
const sessionWith = (answer: Answer) => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const session: Session = {
    config: { pageId: '153125381133' },
    secrets: { apiToken: 'token', appSecret: 'app-secret', verifyToken: 'a-verify-token-of-ours' },
    account: null,
    http: createHttp(async (input, init = {}) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      const [status, body] = answer(url, init);
      return Response.json(body, { status });
    }),
  };
  return { session, calls };
};
const none = () => sessionWith(() => [500, {}]).session;
const signed = (body: object, secret = 'app-secret') => {
  const bytes = Buffer.from(JSON.stringify(body));
  const signature = `sha256=${hmac('sha256', secret, bytes).digest('hex')}`;
  return { url: 'https://crm.example/api', body: bytes, headers: { 'x-hub-signature-256': signature } };
};
// From Meta's documentation.
const notification = {
  object: 'page',
  entry: [
    {
      id: 153125381133,
      time: 1438292065,
      changes: [
        { field: 'leadgen', value: { leadgen_id: 123123123123, page_id: 153125381133, form_id: 12312312312 } },
        { field: 'leadgen', value: { leadgen_id: 5, page_id: 999, form_id: 1 } },
        { field: 'feed', value: {} },
      ],
    },
  ],
};
const LEAD = {
  created_time: '2015-02-28T08:49:14+0000',
  id: '123123123123',
  form_id: '1',
  field_data: [
    { name: 'car_make', values: ['Honda'] },
    { name: 'full_name', values: ['Joe Example'] },
    { name: 'email', values: ['joe@example.com'] },
  ],
};

test('only signed events of the connected page are taken', () => {
  expect(live.webhooks?.receive(none(), signed(notification))).toEqual([
    { externalId: '123123123123', isTest: false, payload: { leadId: '123123123123' } },
  ]);
  expect(() => live.webhooks?.receive(none(), signed(notification, 'guess'))).toThrow(/signature/);
  expect(() => live.webhooks?.receive(none(), { ...signed(notification), headers: {} })).toThrow(/signature/);
  const unset = { ...none(), secrets: {} };
  expect(() => live.webhooks?.receive(unset, signed(notification, ''))).toThrow(/signature/);
});

test('the address is confirmed only to someone who knows the token', () => {
  const ask = (token: string, challenge = '1158201444') =>
    live.webhooks?.challenge?.(
      none(),
      new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': challenge }),
    );
  expect(ask('a-verify-token-of-ours')).toBe('1158201444');
  expect(() => ask('wrong')).toThrow(/verify token/);
  expect(() => ask('a-verify-token-of-ours', '<script>')).toThrow();
});

test('a lead is fetched, also without access to the ad account', async () => {
  const { session, calls } = sessionWith((url) =>
    url.searchParams.get('fields')?.includes('campaign_id')
      ? [400, { error: { code: 100, message: 'nonexisting field (campaign_id)' } }]
      : [200, LEAD],
  );
  expect(await live.leads?.read(session, { leadId: LEAD.id })).toMatchObject({
    fullName: 'Joe Example',
    email: 'joe@example.com',
    submittedAt: new Date('2015-02-28T08:49:14Z'),
    source: 'meta_lead_ads',
    adPlatform: 'meta_ads',
    answers: [{ key: 'car_make', question: 'car make', answer: 'Honda' }],
  });
  expect(calls).toHaveLength(2);
  expect(calls[0]?.url.pathname).toBe('/v27.0/123123123123');
  // The token travels in a header, never in the address.
  expect(calls[0]?.url.search).not.toContain('token');
});

test('Meta’s error codes decide whether to try again', async () => {
  const failing = (code: number) => sessionWith(() => [400, { error: { code } }]).session;
  for (const [code, kind] of [
    [190, 'auth'],
    [4, 'rate_limit'],
    [2, 'temporary'],
    [33, 'rejected'],
  ] as const)
    await expect(live.leads?.read(failing(code), { leadId: '1' })).rejects.toMatchObject({ kind });
});

test('a sync walks through every form and page, then remembers where it began', async () => {
  const { session, calls } = sessionWith((url) => {
    if (url.pathname.endsWith('/leadgen_forms'))
      return [
        200,
        {
          data: [
            { id: '1', name: 'A', status: 'ACTIVE' },
            { id: 2, name: 'B' },
          ],
        },
      ];
    if (url.pathname.endsWith('/1/leads'))
      return url.searchParams.has('after')
        ? [200, { data: [{ ...LEAD, id: 'second' }] }]
        : [200, { data: [LEAD], paging: { next: 'https://x', cursors: { after: 'p2' } } }];
    if (url.pathname.endsWith('/2/leads')) return [200, { data: [] }];
    return [200, { name: 'Page', access_token: 'page-token' }];
  });
  const found: string[] = [];
  let cursor: string | null = null;
  for (let more = true, n = 0; more && n < 10; n++) {
    const page: EventPage | undefined = await live.events?.fetch(session, cursor);
    if (!page) throw new Error('No page');
    found.push(...page.events.map((e) => e.externalId));
    cursor = page.cursor;
    more = page.hasMore;
  }
  expect(found).toEqual([LEAD.id, 'second']);
  expect(Object.keys(JSON.parse(cursor ?? '{}'))).toEqual(['since']);
  const forms = calls.find((c) => c.url.pathname.endsWith('leadgen_forms'));
  expect(new Headers(forms?.init.headers).get('authorization')).toBe('Bearer page-token');
});
