import { execSync } from 'node:child_process';
import { testDatabaseUrl } from '../testing';

execSync('prisma migrate deploy', {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, DATABASE_URL: testDatabaseUrl().href },
});
