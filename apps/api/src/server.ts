import { FileStore, createClaude, type Mail } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { loadConfig, oauthAppsOf } from '@pentacrm/config';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createDb } from '@pentacrm/database';
import { Redis } from 'ioredis';
import { createTransport } from 'nodemailer';
import { Server } from 'node:net';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { buildApp } from './app';

const config = loadConfig();
const db = createDb(config.DATABASE_URL, config.DB_POOL_SIZE);
// While Redis is away its commands fail at once instead of waiting, so the CRM goes on without its cache.
const redis = new Redis(config.REDIS_URL, { enableOfflineQueue: false, commandTimeout: 1000 });
const transport = config.SMTP_URL ? createTransport(config.SMTP_URL) : null;

const app = await buildApp({
  config,
  db,
  redis,
  files: new FileStore(path.resolve(import.meta.dirname, '../../..', config.UPLOAD_DIR)),
  webOrigin: config.WEB_ORIGIN,
  demoMode: config.DEMO_MODE,
  secrets: new SecretBox(config.ENCRYPTION_KEY),
  connectors,
  oauthApps: oauthAppsOf(config),
  http: createHttp(),
  claude: createClaude(config.ANTHROPIC_API_KEY),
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
    // Closing the HTTP server cuts connections that have not sent their request yet. So it first only stops taking
    // new ones, and those that are open get a moment to finish.
    await Promise.race([
      new Promise<void>((resolve) => Server.prototype.close.call(app.server, () => resolve())),
      setTimeout(1000),
    ]);
    await app.close();
    await Promise.allSettled([db.$disconnect(), redis.quit()]);
    process.exit(0);
  });
}
if (redis.status !== 'ready') await new Promise<void>((resolve) => redis.once('ready', () => resolve()));
await app.listen({ host: config.API_HOST, port: config.API_PORT });
