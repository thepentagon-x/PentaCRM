import { afterAll, beforeAll, expect, test } from 'vitest';
import { deleteRecords, refusalFor, refusalForContent } from '../prisma/reset-guard';
import { createAdmin, seedBase, seedDemo } from '../prisma/seed-data';
import { createTestDb, type TestDb } from '../testing';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.drop());

test('the reset refuses every database but the local demo', () => {
  const ok = { DEMO_MODE: 'true', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5442/pentacrm' };
  expect(refusalFor(ok)).toBeNull();
  const refused = [
    { ...ok, DEMO_MODE: 'false' },
    { ...ok, NODE_ENV: 'production' },
    { ...ok, DATABASE_URL: undefined },
    { ...ok, DATABASE_URL: 'mysql://u:p@127.0.0.1:3306/pentacrm' },
    { ...ok, DATABASE_URL: 'postgresql://u:p@db.example.com/pentacrm' },
    { ...ok, DATABASE_URL: 'postgresql://u:p@127.0.0.1/crm' },
    { ...ok, DATABASE_URL: 'postgresql://u:p@127.0.0.1/pentacrm?host=db.example.com' },
  ];
  for (const env of refused) expect(refusalFor(env), JSON.stringify(env)).toBeTruthy();
});

test('demo data is complete, and a reset gives the same workspace again', async () => {
  const { db } = t;
  await seedBase(db);
  expect(await db.leadStage.count(), 'the base seed can run twice').toBe(7);

  const first = await seedDemo(db, 'a-long-demo-password');
  expect(first.leads).toBeGreaterThanOrEqual(50);
  expect(await db.lead.count({ where: { isDemo: false } })).toBe(0);
  expect(await db.duplicateMatch.count()).toBe(2);
  expect(await db.conversionEvent.count({ where: { isDemo: false } })).toBe(0);
  expect(await db.conversionEvent.count()).toBeGreaterThan(0);
  // Every lead's history ends in the stage it is in.
  const wrong = await db.$queryRaw<unknown[]>`
    SELECT l.id FROM "Lead" l WHERE l."stageId" <> (
      SELECT h."toStageId" FROM "LeadStageHistory" h WHERE h."leadId" = l.id ORDER BY h."changedAt" DESC LIMIT 1)`;
  expect(wrong).toEqual([]);

  expect(await refusalForContent(db)).toBeNull();
  // Configuration survives, including what an admin changed.
  await db.workspace.updateMany({ data: { name: 'Acme' } });
  await db.leadStage.update({ where: { name: 'Contacted' }, data: { name: 'Spoken to' } });
  const count = () =>
    Promise.all([db.user.count(), db.team.count(), db.leadForm.count(), db.automation.count(), db.leadStage.count()]);
  const before = await count();
  const demoUser = await db.user.findFirstOrThrow({ where: { isDemo: true } });
  await db.session.create({
    data: { userId: demoUser.id, tokenHash: 'old', expiresAt: new Date(Date.now() + 60_000) },
  });
  await deleteRecords(db);
  expect(await db.lead.count()).toBe(0);
  await seedBase(db);
  expect(await seedDemo(db, 'a-long-demo-password')).toEqual(first);
  expect(await count()).toEqual(before);
  expect(await db.session.count()).toBe(0);
  expect((await db.workspace.findFirst())?.name).toBe('Acme');
  expect(await db.lead.count({ where: { stage: { name: 'Spoken to' } } })).toBeGreaterThan(0);
  expect((await db.lead.aggregate({ _min: { number: true } }))._min.number).toBe(1);

  expect(await createAdmin(db, 'Owner@Example.com', 'a-long-password')).toBe(true);
  expect(await createAdmin(db, 'owner@example.com', 'another-password')).toBe(false);
  expect(await refusalForContent(db), 'real accounts protect the database').toContain('1 account');
});
