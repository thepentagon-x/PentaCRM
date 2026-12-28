/** For integration tests only. Each test file gets its own copy of the migrated `pentacrm_test` database. */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { config } from 'dotenv';
import { Client } from 'pg';
import { seedBase } from './prisma/seed-data';
import { createDb, type Db } from './src/index';

config({ path: path.join(import.meta.dirname, '../../.env'), quiet: true });

export function testDatabaseUrl(): URL {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (url.pathname !== '/pentacrm_test') throw new Error('TEST_DATABASE_URL must name the pentacrm_test database');
  return url;
}

async function admin(sql: string): Promise<void> {
  const url = testDatabaseUrl();
  url.pathname = '/postgres';
  const client = new Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export interface TestDb {
  db: Db;
  url: string;
  drop: () => Promise<void>;
}

/** A fixed suffix replaces the copy an earlier, interrupted run left behind. */
export async function createTestDb(suffix?: 'e2e'): Promise<TestDb> {
  const name = `pentacrm_test_${suffix ?? randomBytes(6).toString('hex')}`;
  if (suffix) await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  for (let attempt = 1; ; attempt++) {
    try {
      await admin(`CREATE DATABASE ${name} TEMPLATE pentacrm_test`);
      break;
    } catch (error) {
      // 55006: another test file is copying the template at this moment.
      if ((error as { code?: string }).code !== '55006' || attempt === 50) throw error;
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
    }
  }
  const url = testDatabaseUrl();
  url.pathname = `/${name}`;
  const db = createDb(url.href, 5);
  await seedBase(db);
  return {
    db,
    url: url.href,
    drop: async () => {
      await db.$disconnect();
      await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
export { seedDemo } from './prisma/seed-data';
