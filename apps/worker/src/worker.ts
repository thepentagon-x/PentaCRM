import { FileStore } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { loadConfig } from '@pentacrm/config';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createDb } from '@pentacrm/database';
import { Redis } from 'ioredis';
import { createServer } from 'node:http';
import path from 'node:path';
import { pino } from 'pino';
import { startJobs } from './jobs';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, name: 'worker' });
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
// BullMQ requires maxRetriesPerRequest: null on worker connections.
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
redis.on('error', (err) => log.error({ err: err.message }, 'redis error'));

const stop = await startJobs(
  {
    db,
    files: new FileStore(path.resolve(import.meta.dirname, '../../..', config.UPLOAD_DIR)),
    webOrigin: config.WEB_ORIGIN,
    demoMode: config.DEMO_MODE,
    secrets: new SecretBox(config.ENCRYPTION_KEY),
    connectors,
    http: createHttp(),
  },
  redis,
  log,
  { providerCallsPerMinute: config.RATE_LIMIT_PROVIDERS },
);

const health = createServer(async (_req, res) => {
  const ok =
    redis.status === 'ready' &&
    (await db.$queryRaw`SELECT 1`.then(
      () => true,
      () => false,
    ));
  res
    .writeHead(ok ? 200 : 503, { 'content-type': 'application/json' })
    .end(JSON.stringify({ status: ok ? 'ok' : 'unavailable' }));
}).listen(config.WORKER_HEALTH_PORT, config.API_HOST, () => log.info('worker started'));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    log.info({ signal }, 'shutting down');
    health.close();
    await stop();
    await Promise.allSettled([db.$disconnect(), redis.quit()]);
    process.exit(0);
  });
}
