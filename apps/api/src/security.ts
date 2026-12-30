import { actorForToken } from '@pentacrm/application';
import { DomainError } from '@pentacrm/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import type { App, AppDeps } from './http';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function sessionCookie(deps: AppDeps) {
  const secure = deps.webOrigin.startsWith('https://');
  // The __Host- prefix makes browsers refuse the cookie unless it is secure and set by this exact host.
  return {
    name: secure ? '__Host-pentacrm' : 'pentacrm',
    options: { path: '/', httpOnly: true, secure, sameSite: 'lax' as const },
  };
}

/** Counts attempts in Redis, so the limit holds across every API instance. */
export async function limitAttempts(
  deps: AppDeps,
  key: string,
  max: number,
  windowSec: number,
  message = 'Too many attempts. Wait a few minutes and try again.',
): Promise<void> {
  const name = `attempts:${createHash('sha256').update(key).digest('hex')}`;
  const [[, count] = []] = (await deps.redis.multi().incr(name).expire(name, windowSec, 'NX').exec()) ?? [];
  if (Number(count) > max) throw new DomainError('RATE_LIMITED', message);
}

/** Session and cross-site checks for every route under /api. */
export function addSecurity(app: App, deps: AppDeps): void {
  const cookie = sessionCookie(deps);
  app.decorateRequest('actor', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onRequest', async (request) => {
    if (request.routeOptions.config.public) return;
    // Another site can make a browser send our cookie, but it cannot add this header or fake its origin.
    if (!SAFE.has(request.method)) {
      const origin = request.headers.origin;
      if (request.headers['x-pentacrm'] !== '1' || (origin && origin !== deps.webOrigin))
        throw new DomainError('FORBIDDEN', 'This request did not come from the CRM');
    }
    if (request.routeOptions.url?.startsWith('/api/v1/auth/') && isSignIn(request)) return;
    const token = request.cookies[cookie.name];
    request.actor = token ? await actorForToken(deps, token) : null;
    request.sessionToken = token ?? null;
    if (!request.actor) throw new DomainError('UNAUTHENTICATED', 'Log in to continue');
  });
}

/** These need the cross-site check but no session yet. */
const SIGN_IN = new Set(['login', 'logout', 'forgot-password', 'set-password']);
const isSignIn = (request: FastifyRequest) => SIGN_IN.has(request.routeOptions.url?.split('/').pop() ?? '');

/**
 * A client that repeats a POST with the same Idempotency-Key gets the first answer again instead of
 * a second record. Keys belong to one user and are kept for a day.
 */
export function addIdempotency(app: App, deps: AppDeps): void {
  const keyOf = (request: FastifyRequest): string | null => {
    const header = request.headers['idempotency-key'];
    if (!request.routeOptions.config.idempotent || typeof header !== 'string' || !header || !request.actor?.userId)
      return null;
    return createHash('sha256').update(`${request.actor.userId}\n${request.routeOptions.url}\n${header}`).digest('hex');
  };
  const reserved = new WeakSet<FastifyRequest>();

  app.addHook('preHandler', async (request, reply: FastifyReply) => {
    const key = keyOf(request);
    if (!key) return;
    const requestHash = createHash('sha256')
      .update(`${request.url}\n${JSON.stringify(request.body ?? null)}`)
      .digest('hex');
    const { count } = await deps.db.idempotencyKey.createMany({
      data: [{ key, requestHash, userId: request.actor?.userId }],
      skipDuplicates: true,
    });
    if (count === 1) {
      reserved.add(request);
      return;
    }
    const earlier = await deps.db.idempotencyKey.findUnique({ where: { key } });
    if (earlier && earlier.requestHash !== requestHash)
      throw new DomainError('CONFLICT', 'This Idempotency-Key was used for a different request');
    if (!earlier?.statusCode) throw new DomainError('CONFLICT', 'The first request with this key is still running');
    // Sent as stored text: it already passed the response check the first time.
    return reply
      .code(earlier.statusCode)
      .header('idempotent-replay', 'true')
      .type('application/json')
      .serializer((v: unknown) => String(v))
      .send(JSON.stringify(earlier.response));
  });
  app.addHook('onSend', async (request, reply, payload) => {
    if (!reserved.has(request)) return payload;
    reserved.delete(request);
    const key = keyOf(request) ?? '';
    // Only a success is final. After a failure the same key may try again.
    if (reply.statusCode < 300 && typeof payload === 'string')
      await deps.db.idempotencyKey.update({
        where: { key },
        data: { statusCode: reply.statusCode, response: JSON.parse(payload) },
      });
    else await deps.db.idempotencyKey.deleteMany({ where: { key } });
    return payload;
  });
}
