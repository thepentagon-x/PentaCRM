/** What Meta's services have in common: the Graph API, its errors, and how its webhooks are proven. */
import type { z } from 'zod';
import { z as zod } from 'zod';
import type { IncomingRequest, Session } from './connector';
import { ProviderError, type RequestOptions } from './http';
import { hmac, isSameSecret } from './signature';

const GRAPH = 'https://graph.facebook.com/v27.0';
const metaError = zod.object({ error: zod.object({ code: zod.number(), error_subcode: zod.number().optional() }) });

/** Meta answers 400 to almost everything. Its own code says what to do about it. */
const EXPIRED = new Set([102, 190, 463, 467]);
const NO_PERMISSION = new Set([3, 10, 131005]);
const TOO_FAST = new Set([4, 17, 32, 341, 368, 613, 80001, 80004, 80005, 80007, 80008, 130429, 131048, 131056]);
const PASSING = new Set([1, 2, 131000, 131016, 133004]);

export const metaErrorCode = (error: unknown): number | null =>
  error instanceof ProviderError ? (metaError.safeParse(error.details.body).data?.error.code ?? null) : null;

/** One request to the Graph API. `explain` gives this connector's own wording for some codes. */
export async function graph<T extends z.ZodType>(
  session: Pick<Session, 'http'>,
  access: { token: string; appSecret: string },
  path: string,
  options: Pick<RequestOptions<T>, 'schema' | 'method' | 'json'> & {
    query?: Record<string, string>;
    explain?: (code: number) => string | undefined;
  },
): Promise<z.output<T>> {
  const { query, explain, ...rest } = options;
  const url = new URL(`${GRAPH}/${path}`);
  url.search = new URLSearchParams({
    ...query,
    // Proves that the caller also knows the app secret. Meta can be told to insist on it.
    appsecret_proof: hmac('sha256', access.appSecret, access.token).digest('hex'),
  }).toString();
  try {
    return await session.http(url.href, { ...rest, token: access.token });
  } catch (error) {
    const code = metaErrorCode(error);
    if (code === null || !(error instanceof ProviderError)) throw error;
    const { details } = error;
    if (EXPIRED.has(code)) throw new ProviderError('auth', 'Meta no longer accepts the access token', details);
    if (NO_PERMISSION.has(code) || (code >= 200 && code < 300))
      throw new ProviderError('auth', 'The access token lacks a permission this needs', details);
    if (TOO_FAST.has(code)) throw new ProviderError('rate_limit', 'Meta asked us to slow down', details);
    if (PASSING.has(code)) throw new ProviderError('temporary', 'Meta is having problems', details);
    throw new ProviderError(error.kind, explain?.(code) ?? `Meta refused the request (code ${code})`, details);
  }
}

/** Reads a webhook after checking that Meta signed exactly these bytes. */
export function readSigned(appSecret: string | undefined, request: IncomingRequest): unknown {
  const given = request.headers['x-hub-signature-256'] ?? '';
  if (!appSecret || !isSameSecret(given, `sha256=${hmac('sha256', appSecret, request.body).digest('hex')}`))
    throw new ProviderError('auth', 'The signature does not match');
  try {
    return JSON.parse(request.body.toString('utf8'));
  } catch {
    throw new ProviderError('rejected', 'The request is not JSON');
  }
}

/** Meta calls the address once when it is entered, to see that it belongs to someone who knows the token. */
export function answerChallenge(verifyToken: string | undefined, query: URLSearchParams): string {
  const challenge = query.get('hub.challenge') ?? '';
  if (
    query.get('hub.mode') !== 'subscribe' ||
    !verifyToken ||
    !isSameSecret(query.get('hub.verify_token') ?? '', verifyToken)
  )
    throw new ProviderError('auth', 'The verify token does not match');
  if (!/^[\w-]{1,200}$/.test(challenge)) throw new ProviderError('rejected', 'The challenge has an unknown shape');
  return challenge;
}

/** The secrets that every Meta connector asks for. */
export const metaSecrets = [
  {
    key: 'appSecret',
    label: 'App secret',
    type: 'secret',
    required: true,
    help: 'In the Meta app: App settings, Basic. Proves that events really come from Meta.',
  },
  {
    key: 'verifyToken',
    label: 'Verify token',
    type: 'secret',
    required: true,
    minLength: 16,
    help: 'A long random text you choose. Enter the same one next to the webhook address in the Meta app.',
  },
] as const;
