/** Removes what is no longer needed. CRM records and their timelines are never touched. */
import type { Deps } from './context';

const DAY = 86_400_000;
/** Days that each kind is kept. Listed in docs/DEPLOYMENT.md. */
const KEEP = { files: 1, answers: 1, links: 30, events: 30, webhooks: 30, runs: 90, log: 92, usage: 400 };

export async function cleanUp(deps: Deps, now = new Date()): Promise<number> {
  const before = (days: number) => ({ lt: new Date(now.getTime() - days * DAY) });
  const { db } = deps;
  const removed = await Promise.all([
    db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    db.userToken.deleteMany({ where: { expiresAt: before(KEEP.links) } }),
    db.idempotencyKey.deleteMany({ where: { createdAt: before(KEEP.answers) } }),
    db.outboxEvent.deleteMany({ where: { publishedAt: before(KEEP.events) } }),
    // These hold what people typed into forms and wrote in messages. By now it is in their lead.
    db.webhookEvent.deleteMany({
      where: { receivedAt: before(KEEP.webhooks), status: { in: ['PROCESSED', 'DUPLICATE', 'FAILED'] } },
    }),
    db.webhookDelivery.deleteMany({ where: { createdAt: before(KEEP.runs) } }),
    db.automationExecution.deleteMany({ where: { finishedAt: before(KEEP.runs) } }),
    // Three months at their longest.
    db.auditLog.deleteMany({ where: { createdAt: before(KEEP.log) } }),
    db.aiUsage.deleteMany({ where: { createdAt: before(KEEP.usage) } }),
    // Files chosen for an email that was never written.
    db.attachment.deleteMany({
      where: {
        createdAt: before(KEEP.files),
        leadId: null,
        dealId: null,
        contactId: null,
        organizationId: null,
        emailMessageId: null,
      },
    }),
  ]);
  return removed.reduce((sum, r) => sum + r.count, 0) + (await removeUnusedFiles(deps, before(KEEP.files).lt));
}

/** Files that no row names: spreadsheets nobody imported, and leftovers of a request that stopped halfway. */
async function removeUnusedFiles({ db, files }: Deps, olderThan: Date): Promise<number> {
  let removed = 0;
  for await (const keys of files.olderThan(olderThan)) {
    const where = { storageKey: { in: keys } };
    const select = { storageKey: true };
    const used = new Set(
      [
        ...(await db.attachment.findMany({ where, select })),
        ...(await db.importJob.findMany({ where: { ...where, finishedAt: null }, select })),
      ].map((row) => row.storageKey),
    );
    const unused = keys.filter((key) => !used.has(key));
    await files.remove(unused);
    removed += unused.length;
  }
  return removed;
}
