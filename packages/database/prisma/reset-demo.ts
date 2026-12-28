import path from 'node:path';
import { config } from 'dotenv';
import { createDb } from '../src/index';
import { emptyDatabase, refusalFor, refusalForContent } from './reset-guard';
import { seedBase, seedDemo } from './seed-data';

config({ path: path.join(import.meta.dirname, '../../../.env'), quiet: true });
const stop = (reason: string) => {
  console.error(`Nothing was changed. ${reason}`);
  process.exit(1);
};

const refusal = refusalFor(process.env);
if (refusal) stop(refusal);
const password = process.env.DEMO_PASSWORD ?? '';
if (password.length < 12) stop('DEMO_PASSWORD needs at least 12 characters.');

const db = createDb(process.env.DATABASE_URL ?? '', 2);
try {
  const reason = await refusalForContent(db);
  // --force covers accounts invited during a demo. It never skips the address checks above.
  if (reason && !(reason.startsWith('It has') && process.argv.includes('--force'))) {
    stop(`${reason}${reason.startsWith('It has') ? ' Add --force to delete them too.' : ''}`);
  }
  await emptyDatabase(db);
  await seedBase(db);
  const { leads, deals } = await seedDemo(db, password);
  console.log(`Demo reset: ${leads} leads, ${deals} deals.`);
} finally {
  await db.$disconnect();
}
