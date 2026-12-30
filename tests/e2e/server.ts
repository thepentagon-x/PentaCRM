/** Runs the built API and web app against a throwaway copy of the test database. Started by Playwright. */
import { Redis } from 'ioredis';
import { spawn } from 'node:child_process';
import path from 'node:path';

import { createTestDb, seedDemo } from '../../packages/database/testing';
import { startClaude } from './claude';
import { E2E_PASSWORD } from './people';

const root = path.join(import.meta.dirname, '../..');
const { db, url } = await createTestDb('e2e');
await seedDemo(db, E2E_PASSWORD);
// WhatsApp allows free text for 24 hours after a message, so the demo customers have just written.
await db.message.updateMany({ where: { direction: 'INBOUND' }, data: { sentAt: new Date() } });
await db.$disconnect();

// Its own numbered Redis database, emptied first, so queues never mix with development.
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390');
redisUrl.pathname = '/15';
const redis = new Redis(redisUrl.href);
await redis.flushdb();
await redis.quit();

const run = (cwd: string, args: string[], env: Record<string, string>) => {
  const child = spawn(process.execPath, args, {
    cwd: path.join(root, cwd),
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  child.on('exit', (code) => process.exit(code ?? 1));
  process.on('exit', () => child.kill());
};
const service = {
  DATABASE_URL: url,
  WEB_ORIGIN: 'http://localhost:3100',
  API_PORT: '4100',
  UPLOAD_DIR: path.join(root, 'test-results/uploads'),
  LOG_LEVEL: 'warn',
  DEMO_MODE: 'true',
  SMTP_URL: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  ANTHROPIC_API_KEY: 'sk-ant-pretend',
  // The pretend Claude in claude.ts. Nothing leaves this computer.
  ANTHROPIC_BASE_URL: await startClaude(),
  RATE_LIMIT_API: '100000',
  RATE_LIMIT_AUTH: '1000',
  RATE_LIMIT_AI: '1000',
  REDIS_URL: redisUrl.href,
};
run('apps/api', ['dist/server.js'], service);
run('apps/worker', ['dist/worker.js'], service);
run('apps/web', ['node_modules/next/dist/bin/next', 'start', '-H', 'localhost', '-p', '3100'], {
  NODE_ENV: 'production',
});
