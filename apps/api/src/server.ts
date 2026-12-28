import { loadConfig } from '@pentacrm/config';
import { createDb } from '@pentacrm/database';
import { Redis } from 'ioredis';
import { buildApp } from './app';

const config = loadConfig();
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
const app = await buildApp({ config, db, redis });
redis.on('error', (err) => app.log.error({ err: err.message }, 'redis error'));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    await Promise.allSettled([db.$disconnect(), redis.quit()]);
    process.exit(0);
  });
}
await app.listen({ host: config.API_HOST, port: config.API_PORT });
