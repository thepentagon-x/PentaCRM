import type { z } from 'zod';

export type ProviderErrorKind =
  /** Access expired or was removed. Someone has to connect again. */
  | 'auth'
  | 'rate_limit'
  /** Worth trying again later: timeouts, 5xx answers, a lost connection. */
  | 'temporary'
  /** The provider understood the request and said no. Trying again gives the same answer. */
  | 'rejected';

/** The message is shown to people and logged, so it never quotes what was sent or received. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly details: { status?: number; retryAfterMs?: number; body?: unknown } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    // Kept off the enumerable fields, so a logger that prints the error does not print the body.
    Object.defineProperty(this, 'details', { value: details, enumerable: false });
  }
  get canRetry() {
    return this.kind === 'temporary' || this.kind === 'rate_limit';
  }
}

export interface RequestOptions<T extends z.ZodType> {
  /** The answer is checked, because a provider can change it without notice. */
  schema: T;
  method?: 'GET' | 'POST' | 'DELETE';
  token?: string;
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  body?: Uint8Array;
  timeoutMs?: number;
  /** The answer is a file: `schema` gets a Buffer instead of parsed JSON. */
  raw?: boolean;
}
export type Http = <T extends z.ZodType>(url: string, options: RequestOptions<T>) => Promise<z.output<T>>;

const MAX_ANSWER_BYTES = 50 * 1024 * 1024;

async function readLimited(res: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new ProviderError('rejected', 'The service sent too much data');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const retryAfter = (res: Response) => {
  const value = res.headers.get('retry-after');
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return ms > 0 ? ms : undefined;
};

/**
 * JSON over HTTPS with a time limit, a size limit and one kind of error. It does not retry: the job
 * queue does, with growing delays, and it survives a restart.
 */
export function createHttp(fetchFn: typeof fetch = fetch): Http {
  return async (url, { schema, method = 'GET', token, headers, json, form, body, timeoutMs = 30_000, raw }) => {
    const host = new URL(url).hostname;
    let res: Response;
    let bytes: Buffer;
    try {
      res = await fetchFn(url, {
        method,
        // A redirect could carry the access token to another address.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body:
          json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form) : (body as RequestInit['body']),
      });
      bytes = await readLimited(res);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('temporary', `${host} could not be reached`);
    }
    let answer: unknown = null;
    try {
      answer = raw && res.ok ? bytes : bytes.length > 0 ? JSON.parse(bytes.toString('utf8')) : {};
    } catch {
      // Handled below: an error page is judged by its status, and a successful answer must be JSON.
    }
    if (!res.ok) {
      const details = { status: res.status, retryAfterMs: retryAfter(res), body: answer };
      if (res.status === 401) throw new ProviderError('auth', `${host} refused the saved access`, details);
      if (res.status === 429) throw new ProviderError('rate_limit', `${host} asked us to slow down`, details);
      if (res.status >= 500 || res.status === 408)
        throw new ProviderError('temporary', `${host} is having problems (${res.status})`, details);
      throw new ProviderError('rejected', `${host} refused the request (${res.status})`, details);
    }
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new ProviderError('rejected', `${host} sent an answer we do not understand`);
    return parsed.data;
  };
}
