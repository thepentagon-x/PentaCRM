import type { AppConfig } from '@pentacrm/config';
import type { Db } from '@pentacrm/database';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  redis: Redis;
}

export async function buildApp({ config, db, redis }: AppDeps) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    trustProxy: config.TRUSTED_PROXIES || false,
    requestIdHeader: false,
    genReqId: () => crypto.randomUUID(),
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  /** The process is up. Used to decide on restarts, so it checks nothing else. */
  app.get('/health/live', { logLevel: 'silent' }, async () => ({ status: 'ok' }));
  /** The process can serve traffic. Used by the load balancer. */
  app.get('/health/ready', { logLevel: 'silent' }, async (_req, reply) => {
    const [database, cache] = await Promise.allSettled([db.$queryRaw`SELECT 1`, redis.ping()]);
    const checks = { database: database.status === 'fulfilled', redis: cache.status === 'fulfilled' };
    const ok = checks.database && checks.redis;
    return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'unavailable', checks });
  });
  return app;
}
