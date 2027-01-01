/** Due-date reminders, and new leads that nobody has. Run every minute by one worker at a time; safe to repeat. */
import { CLOSED_CATEGORIES, SYSTEM_ACTOR } from '@pentacrm/domain';
import { addEvent, notify, type Ctx, type Deps } from './context';
import { OPEN_TASK } from './mappers';

const BATCH = 500;
/** Time for an automation to assign a new lead before anyone is told that nobody has it. */
const TO_ASSIGN_MS = 60_000;
/** Older leads are not reported, for example after the first update to this version. */
const STILL_NEW_MS = 24 * 3_600_000;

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
      stage: { category: { notIn: [...CLOSED_CATEGORIES] } },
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

  // Leads that came in by themselves. Whoever adds or imports a lead without a person already knows.
  const unassigned = await deps.db.$queryRaw<{ id: string; userId: string }[]>`
    SELECT l.id, u.id AS "userId"
    FROM "Lead" l
    JOIN "User" u ON u.status = 'ACTIVE'
    JOIN "Role" r ON r.id = u."roleId" AND r.key IN ('admin', 'manager')
      -- Roles can be changed. Only who may open the lead reads the name of it.
      AND 'records.read_all' = ANY(r.permissions)
    WHERE l."ownerId" IS NULL AND l."createdById" IS NULL AND l."archivedAt" IS NULL
      AND l."createdAt" <= ${new Date(now.getTime() - TO_ASSIGN_MS)}
      AND l."createdAt" > ${new Date(now.getTime() - STILL_NEW_MS)}
      AND NOT EXISTS (
        SELECT 1 FROM "Notification" n WHERE n."dedupeKey" = 'lead-unassigned:' || l.id || ':' || u.id
      )
    ORDER BY l."createdAt" LIMIT ${BATCH}`;
  for (const [id, people] of Map.groupBy(unassigned, (row) => row.id))
    await deps.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { id, ownerId: null, archivedAt: null } });
      if (!lead) return;
      sent++;
      await notify(
        tx,
        ctx,
        people.map((row) => row.userId),
        {
          type: 'lead.unassigned',
          title: `New lead, nobody assigned: ${lead.fullName}`,
          body: lead.company,
          link: `/leads/${id}`,
          dedupeKey: `lead-unassigned:${id}`,
        },
      );
    });
  return sent;
}

const taskLink = (t: { leadId: string | null; dealId: string | null }) =>
  t.leadId ? `/leads/${t.leadId}` : t.dealId ? `/deals/${t.dealId}` : '/tasks';
