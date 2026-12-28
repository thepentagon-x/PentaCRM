/** Runs the built API and web app against a throwaway copy of the test database. Started by Playwright. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createTestDb, seedDemo } from '../../packages/database/testing';
import { E2E_PASSWORD } from './people';

const root = path.join(import.meta.dirname, '../..');
const { db, url } = await createTestDb('e2e');
await seedDemo(db, E2E_PASSWORD);
await db.$disconnect();

const run = (cwd: string, args: string[], env: Record<string, string>) => {
  const child = spawn(process.execPath, args, {
    cwd: path.join(root, cwd),
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  child.on('exit', (code) => process.exit(code ?? 1));
  process.on('exit', () => child.kill());
};
run('apps/api', ['dist/server.js'], {
  DATABASE_URL: url,
  WEB_ORIGIN: 'http://localhost:3100',
  API_PORT: '4100',
  UPLOAD_DIR: path.join(root, 'test-results/uploads'),
  LOG_LEVEL: 'warn',
  DEMO_MODE: 'true',
  SMTP_URL: '',
  RATE_LIMIT_API: '100000',
  RATE_LIMIT_AUTH: '1000',
});
run('apps/web', ['node_modules/next/dist/bin/next', 'start', '-p', '3100'], { NODE_ENV: 'production' });
