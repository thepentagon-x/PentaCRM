import { inspect } from 'node:util';
import { expect, test } from 'vitest';
import { z } from 'zod';
import type { ProviderError } from './index';
import { authorizeUrl, createHttp, exchangeCode, googleOAuth } from './index';

const answering = (status: number, body: unknown, headers = {}) =>
  createHttp(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }));
const call = (http: ReturnType<typeof createHttp>) =>
  http('https://api.example/x', { schema: z.object({ a: z.number() }) });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as ProviderError,
  );

test('answers are checked, and failures sorted by what to do next', async () => {
  expect(await call(answering(200, { a: 1, b: 2 }))).toEqual({ a: 1 });
  for (const [status, kind, retry] of [
    [401, 'auth', false],
    [403, 'rejected', false],
    [400, 'rejected', false],
    [429, 'rate_limit', true],
    [500, 'temporary', true],
  ] as const) {
    const error = await failure(call(answering(status, {})));
    expect([error?.kind, error?.canRetry], String(status)).toEqual([kind, retry]);
  }
  expect((await failure(call(answering(200, '<html>'))))?.kind).toBe('rejected');
  expect((await failure(call(answering(200, { a: 'x' }))))?.kind).toBe('rejected');
  expect((await failure(call(answering(429, {}, { 'retry-after': '7' }))))?.details.retryAfterMs).toBe(7000);
  expect((await failure(call(createHttp(() => Promise.reject(new Error('ECONNRESET'))))))?.kind).toBe('temporary');
});

test('an error never prints what the service answered', async () => {
  const error = await failure(call(answering(400, { error: 'secret@example.org is invalid' })));
  expect(`${inspect(error)} ${JSON.stringify(error)} ${error?.message}`).not.toContain('secret@');
});

test('OAuth uses PKCE, and refuses partial consent', async () => {
  const oauth = googleOAuth(['scope-a', 'scope-b']);
  const url = new URL(
    authorizeUrl(oauth, { clientId: 'id', redirectUri: 'https://crm/cb', state: 's', verifier: 'v' }),
  );
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('code_challenge')).not.toBe('v');
  const input = { clientId: 'id', clientSecret: 'x', code: 'c', verifier: 'v', redirectUri: 'https://crm/cb' };
  const partial = answering(200, { access_token: 't', refresh_token: 'r', scope: 'scope-a' });
  await expect(exchangeCode(partial, oauth, input)).rejects.toThrow(/not given/);
  await expect(exchangeCode(answering(400, { error: 'invalid_grant' }), oauth, input)).rejects.toThrow(/Connect again/);
});
