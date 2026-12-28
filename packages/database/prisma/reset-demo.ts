import { rm } from 'node:fs/promises';
import path from 'node:path';
import { config } from 'dotenv';
import { createDb } from '../src/index';
import { deleteRecords, refusalFor, refusalForContent } from './reset-guard';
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
  // Real accounts suggest real records. --force confirms they may go; accounts are kept. It never skips the address checks above.
  if (reason && !(reason.startsWith('It has') && process.argv.includes('--force'))) {
    stop(
      `${reason}${reason.startsWith('It has') ? ' Their records would be deleted. Add --force if that is fine.' : ''}`,
    );
  }
  const files = await deleteRecords(db);
  const uploads = path.resolve(import.meta.dirname, '../../..', process.env.UPLOAD_DIR ?? './uploads');
  for (const key of files.filter((k) => /^[a-f0-9]{48}$/.test(k)))
    await rm(path.join(uploads, key.slice(0, 2), key), { force: true });
  await seedBase(db);
  const { leads, deals } = await seedDemo(db, password);
  console.log(`Demo reset: ${leads} leads, ${deals} deals. Settings, roles, stages and integrations were kept.`);
} finally {
  await db.$disconnect();
}
