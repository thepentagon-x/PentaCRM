import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { SYSTEM_ACTOR } from '@pentacrm/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { contextOf, router, type App, type AppDeps } from '../http';
import { limitAttempts, sessionCookie } from '../security';

const QUARTER_HOUR = 900;

export function authRoutes(app: App, deps: AppDeps): void {
  const cookie = sessionCookie(deps);
  const limited = { rateLimit: { max: deps.config.RATE_LIMIT_AUTH, timeWindow: '1 minute', skipOnError: false } };
  const meta = (request: FastifyRequest): s.SessionMeta => ({
    ip: request.ip,
    userAgent: request.headers['user-agent'],
    requestId: request.id,
    ttlHours: deps.config.SESSION_TTL_HOURS,
  });
  const systemContext = (request: FastifyRequest): s.Ctx => ({
    ...deps,
    cache: deps.redis,
    actor: SYSTEM_ACTOR,
    requestId: request.id,
    ip: request.ip,
  });
  const signIn = (reply: FastifyReply, session: s.NewSession) =>
    reply.setCookie(cookie.name, session.token, { ...cookie.options, expires: session.expiresAt }).send({ ok: true });
  const schema = (summary: string) => ({ tags: ['Auth'], summary, response: { 200: c.ok } });

  app.post(
    '/auth/login',
    { config: limited, schema: { ...schema('Sign in and set the session cookie'), body: c.loginInput } },
    async (request, reply) => {
      await limitAttempts(deps, `login:${request.body.email.toLowerCase()}`, 10, QUARTER_HOUR);
      return signIn(reply, await s.login(deps, request.body, meta(request)));
    },
  );
  app.post('/auth/logout', { schema: schema('Sign out') }, async (request, reply) => {
    const token = request.cookies[cookie.name];
    if (token) await s.logout(deps, token, { ip: request.ip, requestId: request.id });
    return reply.clearCookie(cookie.name, cookie.options).send({ ok: true as const });
  });
  app.post(
    '/auth/forgot-password',
    { config: limited, schema: { ...schema('Ask for a password link'), body: c.forgotPasswordInput } },
    async (request) => {
      await limitAttempts(deps, `forgot:${request.body.email.toLowerCase()}`, 5, QUARTER_HOUR);
      const mail = await s.requestPasswordReset(systemContext(request), request.body.email, deps.sendMail !== null);
      // Not awaited, so the answer takes the same time whether or not the account exists.
      if (mail) deps.sendMail?.(mail).catch(() => request.log.error('password email could not be sent'));
      return { ok: true as const };
    },
  );
  app.post(
    '/auth/set-password',
    { config: limited, schema: { ...schema('Finish an invitation or password reset'), body: c.setPasswordInput } },
    async (request, reply) => signIn(reply, await s.setPassword(systemContext(request), request.body, meta(request))),
  );
  app.post(
    '/auth/change-password',
    { config: limited, schema: { ...schema('Change your own password'), body: c.changePasswordInput } },
    async (request) => {
      const ctx = contextOf(deps, request);
      await limitAttempts(deps, `change:${ctx.actor.userId}`, 10, QUARTER_HOUR);
      await s.changePassword(ctx, request.body, request.sessionToken ?? '');
      return { ok: true as const };
    },
  );
  const account = router(app, deps, 'Auth');
  account('PATCH /auth/me', {
    summary: 'Change your own details',
    body: c.profileInput,
    returns: c.me,
    run: (ctx, { body }) => s.updateProfile(ctx, body),
  });
  account('GET /auth/me', {
    summary: 'The signed-in user, their permissions and the workspace',
    returns: c.me,
    run: (ctx) => s.getMe(ctx),
  });
}
