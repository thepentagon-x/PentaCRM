import { FileStore, type Mail } from '@pentacrm/application';
import { loadConfig } from '@pentacrm/config';
import { createDb } from '@pentacrm/database';
import { Redis } from 'ioredis';
import { createTransport } from 'nodemailer';
import path from 'node:path';
import { buildApp } from './app';

const config = loadConfig();
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
const transport = config.SMTP_URL ? createTransport(config.SMTP_URL) : null;

const app = await buildApp({
  config,
  db,
  redis,
  files: new FileStore(path.resolve(import.meta.dirname, '../../..', config.UPLOAD_DIR)),
  webOrigin: config.WEB_ORIGIN,
  demoMode: config.DEMO_MODE,
  sendMail:
    transport &&
    (async (mail: Mail) => {
      await transport.sendMail({ from: config.MAIL_FROM, ...mail });
    }),
});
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
