import type * as c from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import { can, forbidden, notFound, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent } from './access';
import {
  difference,
  addActivity,
  addAudit,
  addEvent,
  assertActiveUser,
  iso,
  isoOrNull,
  notify,
  ownScope,
  pageArgs,
  toDate,
  type Ctx,
} from './context';
import { like } from './filters';
import { OPEN_TASK, personRef } from './mappers';

/** People see their own tasks, tasks they created, and tasks on records they can open. */
export const taskScope = (ctx: Ctx): Prisma.TaskWhereInput =>
  can(ctx.actor, 'records.read_all')
    ? {}
    : {
        OR: [
          { assigneeId: ctx.actor.userId ?? '' },
          { createdById: ctx.actor.userId ?? '' },
          { lead: ownScope(ctx) },
          { deal: ownScope(ctx) },
        ],
      };

const include = {
  assignee: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  lead: { select: { id: true, fullName: true } },
  deal: { select: { id: true, name: true } },
} satisfies Prisma.TaskInclude;
type Row = Prisma.TaskGetPayload<{ include: typeof include }>;
const isOpen = (status: string) => status !== 'DONE' && status !== 'CANCELLED';

const taskOut = (t: Row): c.Task => ({
  id: t.id,
  title: t.title,
  description: t.description,
  status: t.status,
  priority: t.priority,
  dueAt: isoOrNull(t.dueAt),
  completedAt: isoOrNull(t.completedAt),
  remindBeforeMin: t.remindBeforeMin,
  assignee: t.assignee,
  createdBy: t.createdBy,
  lead: personRef(t.lead),
  deal: t.deal,
  isOverdue: isOpen(t.status) && !!t.dueAt && t.dueAt < new Date(),
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

export async function listTasks(ctx: Ctx, q: z.output<typeof c.taskListQuery>): Promise<c.Paged<c.Task>> {
  // On a record's own page every task counts, not just the reader's.
  const onRecord = q.leadId ?? q.dealId;
  const where: Prisma.TaskWhereInput = {
    AND: [
      taskScope(ctx),
      q.scope === 'mine' && !onRecord ? { assigneeId: ctx.actor.userId ?? '' } : {},
      q.scope === 'overdue' ? { ...OPEN_TASK, dueAt: { lt: new Date() } } : {},
      q.status ? { status: q.status } : {},
      q.priority ? { priority: q.priority } : {},
      q.assigneeId ? { assigneeId: q.assigneeId } : {},
      q.leadId ? { leadId: q.leadId } : {},
      q.dealId ? { dealId: q.dealId } : {},
      q.search ? { title: like(q.search) } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    ctx.db.task.findMany({
      where,
      include,
      orderBy: [
        { completedAt: { sort: 'desc', nulls: 'first' } },
        { dueAt: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
      ...pageArgs(q),
    }),
    ctx.db.task.count({ where }),
  ]);
  return { data: rows.map(taskOut), page: q.page, pageSize: q.pageSize, total };
}

export async function getTask(ctx: Ctx, id: string): Promise<c.Task> {
  const row = await ctx.db.task.findFirst({ where: { AND: [{ id }, taskScope(ctx)] }, include });
  if (!row) throw notFound('Task');
  return taskOut(row);
}

/** Without permission to assign, a task can only be your own. */
async function assertAssignee(tx: Tx, ctx: Ctx, assigneeId: string | null | undefined): Promise<void> {
  if (!assigneeId || assigneeId === ctx.actor.userId) return;
  if (!can(ctx.actor, 'records.assign')) throw forbidden('You can only assign tasks to yourself');
  await assertActiveUser(tx, assigneeId);
}

export async function createTaskIn(tx: Tx, ctx: Ctx, input: z.output<typeof c.createTaskInput>): Promise<string> {
  requirePermission(ctx.actor, 'records.write');
  await assertParent(tx, ctx, { leadId: input.leadId, dealId: input.dealId }, { optional: true });
  const assigneeId = input.assigneeId === undefined ? ctx.actor.userId : input.assigneeId;
  await assertAssignee(tx, ctx, assigneeId);
  const task = await tx.task.create({
    data: {
      ...input,
      assigneeId,
      dueAt: toDate(input.dueAt),
      completedAt: input.status === 'DONE' ? new Date() : null,
      createdById: ctx.actor.userId,
    },
  });
  if (task.leadId || task.dealId)
    await addActivity(tx, ctx, {
      type: 'task.created',
      summary: 'added a task',
      detail: task.title,
      leadId: task.leadId,
      dealId: task.dealId,
    });
  await addAudit(tx, ctx, 'task.created', task.id);
  await addEvent(tx, ctx, 'task.created', 'task', task.id);
  await notify(tx, ctx, [assigneeId], {
    type: 'task.assigned',
    title: `New task: ${task.title}`,
    link: `/tasks?task=${task.id}`,
  });
  return task.id;
}

export async function createTask(ctx: Ctx, input: z.output<typeof c.createTaskInput>): Promise<c.Task> {
  const id = await ctx.db.$transaction((tx) => createTaskIn(tx, ctx, input));
  return getTask(ctx, id);
}

export async function updateTask(ctx: Ctx, id: string, input: z.output<typeof c.updateTaskInput>): Promise<c.Task> {
  requirePermission(ctx.actor, 'records.write');
  const row = await ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id}::uuid FOR UPDATE`;
    const task = await tx.task.findFirst({ where: { AND: [{ id }, taskScope(ctx)] } });
    if (!task) throw notFound('Task');
    await assertParent(
      tx,
      ctx,
      {
        leadId: input.leadId === task.leadId ? null : input.leadId,
        dealId: input.dealId === task.dealId ? null : input.dealId,
      },
      { optional: true },
    );
    const reassigned = input.assigneeId !== undefined && input.assigneeId !== task.assigneeId;
    if (reassigned) await assertAssignee(tx, ctx, input.assigneeId);
    const dueAt = toDate(input.dueAt);
    const rescheduled = dueAt !== undefined && dueAt?.getTime() !== task.dueAt?.getTime();
    const finished = input.status === 'DONE' && task.status !== 'DONE';
    const updated = await tx.task.update({
      where: { id },
      data: {
        ...input,
        dueAt,
        ...(rescheduled || input.remindBeforeMin !== undefined ? { remindedAt: null } : {}),
        ...(rescheduled ? { overdueNotifiedAt: null } : {}),
        ...(finished ? { completedAt: new Date() } : {}),
        ...(input.status && input.status !== 'DONE' ? { completedAt: null } : {}),
      },
      include,
    });
    if (finished && (task.leadId || task.dealId))
      await addActivity(tx, ctx, {
        type: 'task.completed',
        summary: 'finished a task',
        detail: task.title,
        leadId: task.leadId,
        dealId: task.dealId,
      });
    const logged = difference(task, updated, input);
    if (logged) await addAudit(tx, ctx, 'task.updated', id, logged);
    if (reassigned)
      await notify(tx, ctx, [input.assigneeId], {
        type: 'task.assigned',
        title: `New task: ${updated.title}`,
        link: `/tasks?task=${id}`,
      });
    return updated;
  });
  return taskOut(row);
}

export async function deleteTask(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.write');
  await ctx.db.$transaction(async (tx) => {
    const task = await tx.task.findFirst({ where: { AND: [{ id }, taskScope(ctx)] } });
    if (!task) throw notFound('Task');
    if (task.createdById !== ctx.actor.userId && !can(ctx.actor, 'records.delete'))
      throw forbidden('Only the person who added this task can delete it');
    await tx.task.delete({ where: { id } });
    await addAudit(tx, ctx, 'task.deleted', id);
  });
}
