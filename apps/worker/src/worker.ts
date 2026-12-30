import { FileStore, createClaude, type Deps } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { loadConfig, oauthAppsOf } from '@pentacrm/config';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createDb } from '@pentacrm/database';
import { Redis } from 'ioredis';
import { createServer } from 'node:http';
import path from 'node:path';
import { pino } from 'pino';
import { startJobs } from './jobs';
import { createMetrics } from './metrics';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, name: 'worker' });
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
// BullMQ requires maxRetriesPerRequest: null on worker connections.
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
redis.on('error', (err) => log.error({ err: err.message }, 'redis error'));

const deps: Deps = {
  db,
  files: new FileStore(path.resolve(import.meta.dirname, '../../..', config.UPLOAD_DIR)),
  webOrigin: config.WEB_ORIGIN,
  demoMode: config.DEMO_MODE,
  secrets: new SecretBox(config.ENCRYPTION_KEY),
  connectors,
  oauthApps: oauthAppsOf(config),
  http: createHttp(),
  claude: createClaude(config.ANTHROPIC_API_KEY),
};
const { stop, queues } = await startJobs(deps, redis, log, { providerCallsPerMinute: config.RATE_LIMIT_PROVIDERS });
const metrics = createMetrics(deps, queues);

const health = createServer(async (req, res) => {
  if (req.url === '/metrics') {
    const text = await metrics.metrics().catch(() => null);
    res.writeHead(text === null ? 503 : 200, { 'content-type': metrics.contentType }).end(text ?? '');
    return;
  }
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
