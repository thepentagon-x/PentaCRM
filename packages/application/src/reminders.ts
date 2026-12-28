/** Due-date reminders. Run every minute by one worker at a time; safe to repeat. */
import { SYSTEM_ACTOR } from '@pentacrm/domain';
import { addEvent, notify, type Ctx, type Deps } from './context';
import { OPEN_TASK } from './mappers';

const BATCH = 500;

export async function sendReminders(deps: Deps, now = new Date()): Promise<number> {
  const ctx: Ctx = { ...deps, actor: SYSTEM_ACTOR };
  let sent = 0;

  const upcoming = await deps.db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Task"
    WHERE status IN ('BACKLOG', 'TODO', 'IN_PROGRESS') AND "assigneeId" IS NOT NULL AND "remindedAt" IS NULL
      AND "remindBeforeMin" IS NOT NULL AND "dueAt" > ${now}
      AND "dueAt" - make_interval(mins => "remindBeforeMin") <= ${now}
    ORDER BY "dueAt" LIMIT ${BATCH}`;
  for (const { id } of upcoming)
    await deps.db.$transaction(async (tx) => {
      // The condition is checked again, so two workers cannot both send it.
      const { count } = await tx.task.updateMany({ where: { id, remindedAt: null }, data: { remindedAt: now } });
      const task = await tx.task.findUnique({ where: { id } });
      if (count === 0 || !task) return;
      sent++;
      await notify(tx, ctx, [task.assigneeId], {
        type: 'task.reminder',
        title: `Task due soon: ${task.title}`,
        link: taskLink(task),
        dedupeKey: `task-reminder:${id}:${task.dueAt?.toISOString()}`,
      });
    });

  const overdue = await deps.db.task.findMany({
    where: { ...OPEN_TASK, dueAt: { lte: now }, overdueNotifiedAt: null },
    orderBy: { dueAt: 'asc' },
    take: BATCH,
  });
  for (const task of overdue)
    await deps.db.$transaction(async (tx) => {
      const { count } = await tx.task.updateMany({
        where: { id: task.id, overdueNotifiedAt: null },
        data: { overdueNotifiedAt: now },
      });
      if (count === 0) return;
      sent++;
      await notify(tx, ctx, [task.assigneeId], {
        type: 'task.overdue',
        title: `Task overdue: ${task.title}`,
        link: taskLink(task),
        dedupeKey: `task-overdue:${task.id}:${task.dueAt?.toISOString()}`,
      });
      await addEvent(tx, ctx, 'task.overdue', 'task', task.id);
    });

  const followUps = await deps.db.lead.findMany({
    where: {
      followUpAt: { lte: now },
      followUpRemindedAt: null,
      archivedAt: null,
      ownerId: { not: null },
      stage: { category: { notIn: ['WON', 'LOST'] } },
    },
    orderBy: { followUpAt: 'asc' },
    take: BATCH,
    select: { id: true, fullName: true, ownerId: true, followUpAt: true },
  });
  for (const lead of followUps)
    await deps.db.$transaction(async (tx) => {
      const { count } = await tx.lead.updateMany({
        where: { id: lead.id, followUpRemindedAt: null },
        data: { followUpRemindedAt: now },
      });
      if (count === 0) return;
      sent++;
      await notify(tx, ctx, [lead.ownerId], {
        type: 'lead.follow_up',
        title: `Follow up with ${lead.fullName}`,
        link: `/leads/${lead.id}`,
        dedupeKey: `follow-up:${lead.id}:${lead.followUpAt?.toISOString()}`,
      });
    });
  return sent;
}

const taskLink = (t: { leadId: string | null; dealId: string | null }) =>
  t.leadId ? `/leads/${t.leadId}` : t.dealId ? `/deals/${t.dealId}` : '/tasks';
