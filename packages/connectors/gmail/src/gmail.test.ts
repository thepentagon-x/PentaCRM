import type { ProviderError } from '@pentacrm/connector-sdk';
import { createHttp, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { gmail } from './index';
import { buildMime, message, parseMessage, plain } from './mime';

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');
const raw = (id: string, over: object = {}) => ({
  id,
  threadId: `t-${id}`,
  labelIds: ['INBOX', 'UNREAD'],
  internalDate: '1700000000000',
  payload: {
    mimeType: 'text/plain',
    headers: [
      { name: 'From', value: '"Doe, Jane" <Jane@Example.org>' },
      { name: 'To', value: 'me@example.com, "B, C" <b@example.com>' },
      { name: 'Message-ID', value: `<${id}@mail>` },
      { name: 'Subject', value: 'Hi' },
    ],
    body: { size: 5, data: b64('Hello') },
  },
  ...over,
});
/** Answers by path, and records every request. */
function fake(routes: Record<string, (url: URL, init?: RequestInit) => unknown>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const http = createHttp(async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const route = Object.entries(routes).find(([path]) => url.pathname.endsWith(path));
    const answer = route?.[1](url, init);
    return answer instanceof Response ? answer : Response.json(answer ?? {}, { status: route ? 200 : 404 });
  });
  const session: Session = { config: {}, secrets: { accessToken: 'token' }, account: 'me@example.com', http };
  return { session, calls };
}
const email = gmail.live.email;
if (!email) throw new Error('No email operations');

test('first reads recent mail, then follows changes, and starts over when history is gone', async () => {
  const { session } = fake({
    '/profile': () => ({ emailAddress: 'me@example.com', historyId: '100' }),
    '/messages': (url) =>
      url.searchParams.get('pageToken')
        ? { messages: [{ id: 'b' }] }
        : { messages: [{ id: 'a' }], nextPageToken: 'p2' },
    '/messages/a': () => raw('a'),
    '/messages/b': () => raw('b'),
    '/messages/c': () => raw('c'),
    '/messages/draft': () => raw('draft', { labelIds: ['DRAFT'] }),
    '/history': (url) =>
      url.searchParams.get('startHistoryId') === '1'
        ? new Response('{}', { status: 404 })
        : {
            history: [{ messagesAdded: ['c', 'c', 'draft', 'deleted'].map((id) => ({ message: { id } })) }],
            historyId: '120',
          },
  });
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let more = true; more;) {
    const page = await email.readPage(session, cursor);
    seen.push(...page.messages.map((m) => `${m.id}${page.isBackfill ? '-old' : ''}`));
    cursor = page.cursor;
    more = page.hasMore;
  }
  expect(seen).toEqual(['a-old', 'b-old', 'c']);
  expect(JSON.parse(cursor ?? '')).toEqual({ mode: 'history', from: '120' });
  const restarted = await email.readPage(session, JSON.stringify({ mode: 'history', from: '1' }));
  expect([restarted.isBackfill, restarted.messages[0]?.id]).toEqual([true, 'a']);
});

test('messages are read whatever their structure and character set', () => {
  const parsed = parseMessage(
    message.parse(
      raw('x', {
        payload: {
          ...raw('x').payload,
          mimeType: 'multipart/mixed',
          body: { size: 0 },
          parts: [
            {
              mimeType: 'multipart/alternative',
              parts: [
                {
                  mimeType: 'text/html',
                  headers: [{ name: 'Content-Type', value: 'text/html; charset="iso-8859-1"' }],
                  body: { size: 9, data: b64(Buffer.from('<style>x{}</style><p>Caf\xe9</p>', 'latin1')) },
                },
              ],
            },
            { mimeType: 'application/pdf', filename: 'a.pdf', body: { size: 4, attachmentId: 'att' } },
          ],
        },
      }),
    ),
  );
  expect(parsed).toMatchObject({
    from: { address: 'jane@example.org', name: 'Doe, Jane' },
    to: ['me@example.com', 'b@example.com'],
    text: 'Café',
    isAutomated: false,
    attachments: [{ id: 'att', fileName: 'a.pdf' }],
  });
  const newsletter = raw('n');
  newsletter.payload.headers.push({ name: 'List-Unsubscribe', value: '<mailto:x@y.z>' });
  expect(parseMessage(message.parse(newsletter)).isAutomated).toBe(true);
});

const outgoing = {
  rfcMessageId: '<m1@example.com>',
  from: { address: 'me@example.com', name: 'Me' },
  to: ['a@example.org'],
  cc: [],
  bcc: ['hidden@example.org'],
  subject: 'Offer\r\nBcc: attacker@example.net',
  text: 'Text',
  html: '<p>Text</p>',
  threadId: 't1',
  references: ['<0@x>', '<1@x>'],
  attachments: [{ fileName: 'ü.txt', contentType: 'text/plain', content: Buffer.from('file') }],
  isAutomated: false,
  mayExist: false,
};

test('a subject cannot add recipients, and replies keep their thread', async () => {
  const text = (await buildMime(outgoing)).toString();
  expect(text).not.toMatch(/^Bcc: attacker/m);
  expect(text).toMatch(/^Bcc: hidden@example.org\r$/m);
  expect(text).toMatch(/^In-Reply-To: <1@x>\r$/m);
  expect(text).not.toMatch(/^Auto-Submitted/m);
  expect((await buildMime({ ...outgoing, isAutomated: true })).toString()).toMatch(
    /^Auto-Submitted: auto-generated\r$/m,
  );
  const { session, calls } = fake({ '/messages/send': () => ({ id: 'g1', threadId: 't1' }) });
  expect(await email.send(session, outgoing)).toEqual({ id: 'g1', threadId: 't1' });
  const body = Buffer.from(calls[0]?.init?.body as Uint8Array).toString();
  expect(body).toContain('{"threadId":"t1"}');
  expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer token');
});

test('a repeated attempt finds the message that already went out', async () => {
  const { session, calls } = fake({ '/messages': () => ({ messages: [{ id: 'g1', threadId: 't1' }] }) });
  expect(await email.send(session, { ...outgoing, mayExist: true })).toEqual({ id: 'g1', threadId: 't1' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url.searchParams.get('q')).toBe('rfc822msgid:m1@example.com');
});

test('a full quota is worth waiting for, missing access is not', async () => {
  const refuse = (reason: string) =>
    fake({ '/profile': () => Response.json({ error: { errors: [{ reason }] } }, { status: 403 }) }).session;
  const kind = (reason: string) =>
    gmail.live.check(refuse(reason)).then(
      () => null,
      (e: unknown) => (e as ProviderError).kind,
    );
  expect(await kind('userRateLimitExceeded')).toBe('rate_limit');
  expect(await kind('insufficientPermissions')).toBe('auth');
});

test('HTML becomes text in one pass, whatever a stranger sends', () => {
  const html =
    '<HEAD><title>x</title></HEAD><style>p{}</style><!-- a > b --><p>One &amp; two</p>Three<br/>four<script>bad()</script>';
  expect(plain(html).split(/\s*\n\s*/)).toEqual(['One & two', 'Three', 'four']);
  const started = performance.now();
  for (const piece of ['<style>', '<style', '<', '<!--', '<br ', '</p']) plain(piece.repeat(500_000 / piece.length));
  expect(performance.now() - started).toBeLessThan(2000);
});
