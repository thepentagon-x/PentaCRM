import path from 'node:path';
import { config } from 'dotenv';
import { createDb } from '../src/index';
import { createAdmin, seedBase, seedDemo } from './seed-data';

config({ path: path.join(import.meta.dirname, '../../../.env'), quiet: true });
const { DATABASE_URL, DEMO_MODE, DEMO_PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');

const db = createDb(DATABASE_URL, 2);
try {
  await seedBase(db);
  console.log('Roles, stages and sources are ready.');
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const created = await createAdmin(db, ADMIN_EMAIL, ADMIN_PASSWORD);
    console.log(created ? 'Administrator created.' : 'That administrator already exists; nothing changed.');
  }
  if (DEMO_MODE === 'true') {
    if ((await db.lead.count()) > 0 || (await db.user.count({ where: { isDemo: true } })) > 0) {
      console.log('Records already exist, so no demo data was added. Use pnpm demo:reset to start again.');
    } else {
      if (!DEMO_PASSWORD || DEMO_PASSWORD.length < 12) throw new Error('DEMO_PASSWORD needs at least 12 characters');
      const { leads, deals } = await seedDemo(db, DEMO_PASSWORD);
      console.log(`Demo data added: ${leads} leads, ${deals} deals.`);
    }
  }
} finally {
  await db.$disconnect();
}
