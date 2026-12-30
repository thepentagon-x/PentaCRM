import { forget, type Ctx, type Deps, type Mail } from '@pentacrm/application';
import type { AppConfig } from '@pentacrm/config';
import type { Actor } from '@pentacrm/domain';
import type {
  FastifyBaseLogger,
  FastifyContextConfig,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  RawServerDefault,
} from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
    sessionToken: string | null;
  }
  interface FastifyContextConfig {
    /** Works without signing in. Every other route needs a session. */
    public?: boolean;
    /** Honours the Idempotency-Key header. */
    idempotent?: boolean;
    /** Costs money at Anthropic, so each person has a limit. */
    asksAi?: boolean;
  }
}

export interface AppDeps extends Deps {
  config: AppConfig;
  redis: Redis;
  /** Null when no mail server is configured. */
  sendMail: ((mail: Mail) => Promise<void>) | null;
}
export type App = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

const parse = <T extends z.ZodType>(schema: T | undefined, value: unknown) =>
  // Already checked by the route's validator; this only recovers the type.
  (schema ? value : undefined) as z.output<T>;

export interface RouteOptions<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType, R extends z.ZodType> {
  summary: string;
  params?: P;
  query?: Q;
  body?: B;
  /** The answer is checked against this, so nothing unplanned can leave the server. */
  returns?: R;
  status?: 200 | 201 | 202;
  idempotent?: boolean;
  /** For example a stricter rate limit. */
  config?: FastifyContextConfig;
  run: (
    ctx: Ctx,
    input: { params: z.output<P>; query: z.output<Q>; body: z.output<B>; request: FastifyRequest; reply: FastifyReply },
  ) => Promise<z.input<R> | void>;
}

/** Adds a JSON route: validates input, builds the service context, calls one service and checks the output. */
export function router(app: App, deps: AppDeps, tag: string) {
  return <
    P extends z.ZodType = z.ZodUndefined,
    Q extends z.ZodType = z.ZodUndefined,
    B extends z.ZodType = z.ZodUndefined,
    R extends z.ZodType = z.ZodUndefined,
  >(
    route: `${'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'} /${string}`,
    options: RouteOptions<P, Q, B, R>,
  ): void => {
    const [method = 'GET', url = '/'] = route.split(' ');
    const { params, query, body, returns, status = 200 } = options;
    app.route({
      method,
      url,
      config: { ...options.config, idempotent: options.idempotent },
      schema: {
        tags: [tag],
        summary: options.summary,
        ...(params ? { params } : {}),
        ...(query ? { querystring: query } : {}),
        ...(body ? { body } : {}),
        response: returns ? { [status]: returns } : { 204: z.null().describe('Done') },
      },
      handler: async (request, reply) => {
        const ctx = contextOf(deps, request);
        const result = await options.run(ctx, {
          params: parse(params, request.params),
          query: parse(query, request.query),
          body: parse(body, request.body),
          request,
          reply,
        });
        // People see their own changes at once.
        if (method !== 'GET' && ctx.actor.userId) await forget(ctx, `user:${ctx.actor.userId}`);
        if (reply.sent) return reply;
        return returns ? reply.code(status as 204).send(result as null) : reply.code(204).send(null);
      },
    });
  };
}

export function contextOf(deps: AppDeps, request: FastifyRequest): Ctx {
  if (!request.actor) throw new Error('This route needs a signed-in user');
  return {
    db: deps.db,
    files: deps.files,
    webOrigin: deps.webOrigin,
    demoMode: deps.demoMode,
    secrets: deps.secrets,
    connectors: deps.connectors,
    oauthApps: deps.oauthApps,
    http: deps.http,
    cache: deps.redis,
    claude: deps.claude,
    actor: request.actor,
    requestId: request.id,
    ip: request.ip,
  };
}

/** One file and the text fields sent before it. */
export async function readUpload(request: FastifyRequest, maxBytes: number) {
  const file = await request.file({ limits: { fileSize: maxBytes, files: 1, fields: 10 } });
  if (!file) return null;
  const data = await file.toBuffer();
  const fields = Object.fromEntries(
    Object.entries(file.fields).flatMap(([key, part]) =>
      part && !Array.isArray(part) && part.type === 'field' ? [[key, String(part.value)]] : [],
    ),
  );
  return { name: file.filename, contentType: file.mimetype, data, fields };
}
