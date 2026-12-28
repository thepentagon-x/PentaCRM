import type { Deps } from './context';

/**
 * Work that was asked for before this moment and is not finished. Usually a queue still holds it. After Redis lost
 * its data, or a backup was restored, nothing does. The caller knows the queues and decides.
 */
export async function unfinishedWork({ db }: Deps, before: Date) {
  const select = { id: true } as const;
  const [emails, messages, imports, webhooks] = await Promise.all([
    db.emailMessage.findMany({ where: { status: 'QUEUED', updatedAt: { lt: before } }, select, take: 500 }),
    db.message.findMany({
      where: { status: 'QUEUED', direction: 'OUTBOUND', externalId: null, createdAt: { lt: before } },
      select,
      take: 500,
    }),
    db.importJob.findMany({
      where: { status: { in: ['PENDING', 'RUNNING'] }, createdAt: { lt: before } },
      select,
      take: 500,
    }),
    db.webhookEvent.findMany({
      where: { status: { in: ['RECEIVED', 'PROCESSING'] }, receivedAt: { lt: before } },
      select,
      take: 500,
    }),
  ]);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  const found = { emails: ids(emails), messages: ids(messages), imports: ids(imports), webhooks: ids(webhooks) };
  // Asked for, but not handed to a queue yet. That will still happen.
  const waiting = await db.outboxEvent.findMany({
    where: { publishedAt: null, entityId: { in: Object.values(found).flat() } },
    select: { entityId: true },
  });
  return { ...found, waiting: waiting.map((e) => e.entityId) };
}
