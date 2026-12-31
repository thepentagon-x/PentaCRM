import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { addErrorHandling } from './errors';
import type { App, AppDeps } from './http';
import { aiRoutes } from './routes/ai';
import { authRoutes } from './routes/auth';
import { automationRoutes } from './routes/automate';
import { captureRoutes } from './routes/capture';
import { connectRoutes } from './routes/connect';
import { crmRoutes } from './routes/crm';
import { recordRoutes } from './routes/records';
import { settingsRoutes } from './routes/settings';
import { workRoutes } from './routes/work';
import { addIdempotency, addSecurity } from './security';

export type { AppDeps } from './http';

export async function buildApp(deps: AppDeps): Promise<App> {
  const { config, db, redis } = deps;
  const app: App = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
      serializers: {
        // Paths only: query strings carry search text such as names and email addresses.
        req: (r) => ({ method: r.method, path: r.url?.split('?')[0], ip: r.ip }),
      },
    },
    trustProxy: config.TRUSTED_PROXIES || false,
    requestIdHeader: false,
    // While stopping, requests that were already accepted are finished, not refused.
    return503OnClosing: false,
    genReqId: () => crypto.randomUUID(),
    routerOptions: { maxParamLength: 200 },
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  addErrorHandling(app, deps);

  /** The process is up. Used to decide on restarts, so it checks nothing else. */
  app.get('/health/live', { logLevel: 'silent' }, async () => ({ status: 'ok' }));
  /** The process can serve traffic. Used by the load balancer. */
  app.get('/health/ready', { logLevel: 'silent' }, async (_req, reply) => {
    const [database, cache] = await Promise.allSettled([db.$queryRaw`SELECT 1`, redis.ping()]);
    const checks = { database: database.status === 'fulfilled', redis: cache.status === 'fulfilled' };
    const ok = checks.database && checks.redis;
    return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'unavailable', checks });
  });

  // The proxy passes on /api only, so this is reachable from the inside network and nowhere else.
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const duration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'Time to answer',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  app.get('/metrics', { logLevel: 'silent' }, async (_req, reply) =>
    reply.type(registry.contentType).send(await registry.metrics()),
  );
  app.addHook('onResponse', async (request, reply) => {
    // The pattern of the address, not the address: that would make a new series for every record.
    const route = request.routeOptions.url;
    if (route?.startsWith('/api/'))
      duration.observe(
        { method: request.method, route, status: `${Math.floor(reply.statusCode / 100)}xx` },
        reply.elapsedTime / 1000,
      );
  });

  await app.register(cookie);
  await app.register(helmet, {
    // The documentation page needs its own scripts and styles; JSON answers need nothing.
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'] },
    },
    // Set by the reverse proxy, which knows whether the site uses HTTPS.
    strictTransportSecurity: false,
  });
  await app.register(multipart, { limits: { files: 1, fields: 10, fieldSize: 10_000 } });
  await app.register(rateLimit, {
    // Added as a hook below, ahead of the session check, so requests without a session count too.
    global: false,
    redis,
    nameSpace: 'rate:',
    max: config.RATE_LIMIT_API,
    timeWindow: '1 minute',
    // A Redis outage should slow nobody down. Sign-in has its own counter, which fails closed.
    skipOnError: true,
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'PentaCRM API',
        version: '1.0.0',
        description:
          'Sign in with POST /api/v1/auth/login, then send the session cookie. Every change needs the header `x-pentacrm: 1`.',
      },
      components: {
        securitySchemes: {
          session: { type: 'apiKey', in: 'cookie', name: 'pentacrm' },
          apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' },
        },
      },
      security: [{ session: [] }],
    },
    transform: jsonSchemaTransform,
  });

  await app.register(async (root) => {
    const api = root as App;
    const general = api.rateLimit();
    api.addHook('onRequest', async function (request, reply) {
      // Only one limiter runs for a request, so routes with a stricter limit must skip this one.
      if (!request.routeOptions.config.rateLimit) await general.call(this, request, reply);
    });
    addSecurity(api, deps);
    addIdempotency(api, deps);
    // Behind the same session check, because it describes the whole API.
    await api.register(swaggerUi, { routePrefix: '/api/docs' });
    await api.register(
      async (scope) => {
        const v1 = scope as App;
        v1.addHook('onSend', async (_request, reply) => {
          if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
        });
        authRoutes(v1, deps);
        crmRoutes(v1, deps);
        recordRoutes(v1, deps);
        settingsRoutes(v1, deps);
        workRoutes(v1, deps);
        connectRoutes(v1, deps);
        captureRoutes(v1, deps);
        automationRoutes(v1, deps);
        await v1.register(async (ai) => aiRoutes(ai as App, deps));
      },
      { prefix: '/api/v1' },
    );
  });
  return app;
}
