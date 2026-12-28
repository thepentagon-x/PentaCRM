import type { ErrorResponse } from '@pentacrm/contracts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export function toQueryString(query?: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text && `?${text}`;
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Query;
  signal?: AbortSignal;
}

/**
 * Ids in paths can come from the address bar. Plain segments only, so "../" or an encoded slash in a
 * link cannot turn a signed-in user's request into a different one.
 */
const PLAIN_PATH = /^(\/[A-Za-z0-9_-]+)+$/;

export async function api<T>(path: string, { method = 'GET', body, query, signal }: Options = {}): Promise<T> {
  if (!PLAIN_PATH.test(path)) throw new ApiError(404, 'NOT_FOUND', 'This page does not exist. Check the link.');
  if (process.env.NEXT_PUBLIC_SHOWCASE === 'true') return fromShowcase<T>(path, { method, body, query });
  const isForm = body instanceof FormData;
  const response = await fetch(`/api/v1${path}${toQueryString(query)}`, {
    method,
    signal,
    // The API refuses changes without this header, which other sites cannot send.
    headers: { 'x-pentacrm': '1', ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new ApiError(0, 'NETWORK', 'The server could not be reached. Check your connection and try again.');
  });
  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (payload as ErrorResponse | null)?.error;
    if (response.status === 401 && !path.startsWith('/auth/')) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    throw new ApiError(
      response.status,
      error?.code ?? 'UNKNOWN',
      error?.message ?? 'Something went wrong. Try again.',
      error?.details,
    );
  }
  return payload as T;
}

/** Without a server, the browser answers from sample data. See docs/SHOWCASE.md. */
async function fromShowcase<T>(path: string, { method = 'GET', body, query }: Options): Promise<T> {
  const { answer, failure } = await import('@/showcase/server');
  try {
    return (await answer(method, path, Object.fromEntries(new URLSearchParams(toQueryString(query))), body)) as T;
  } catch (error) {
    const known = failure(error);
    if (!known) throw error;
    throw new ApiError(known.status, known.code, known.message, known.details);
  }
}

const AFTER_LOGOUT = process.env.NEXT_PUBLIC_SHOWCASE === 'true' ? '/' : '/login';
export const logOut = () =>
  void api('/auth/logout', { method: 'POST' }).finally(() => window.location.assign(AFTER_LOGOUT));
