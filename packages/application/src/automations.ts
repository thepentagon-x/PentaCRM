/**
 * Automations: a trigger, conditions and steps. A run is a row in the database. Every step is saved in one
 * transaction with the run's progress, so a crash or a second worker never repeats a step.
 */
import { ProviderError } from '@pentacrm/connector-sdk';
import * as c from '@pentacrm/contracts';
import type { Automation, AutomationExecution, Prisma, Tx } from '@pentacrm/database';
import {
  SYSTEM_ACTOR,
  DomainError,
  can,
  conflict,
  invalid,
  notFound,
  requirePermission,
  type Actor,
  type Milestone,
} from '@pentacrm/domain';
import { z } from 'zod';
import { actorForUser } from './auth';
import { addActivity, addAudit, iso, isoOrNull, notify, pageArgs, settingsOf, type Ctx, type Deps } from './context';
import { startConversion } from './conversions';
import { composeEmailIn } from './emails';
import { leadFilter } from './filters';
import { assignLeadIn, moveLeadIn, updateLeadIn } from './leads';
import { isPublicHttps, postPublic, type PostPublic } from './public-https';
import { checkCron, nextTick } from './schedule';
import { createTaskIn } from './tasks';

type Input = z.output<typeof c.automationInput>;
type Step = c.AutomationStep;
type Action<T extends Step['type']> = Extract<Step, { type: T }>;
const stepList = z.array(c.automationStep);
const logList = c.execution.shape.log;

// ───────────── Managing ─────────────

/** An automation works on every lead, so whoever builds one must be allowed to do the same by hand. */
export function assertManage(ctx: Ctx, steps: Step[] = []): void {
  requirePermission(ctx.actor, 'automations.manage');
  requirePermission(ctx.actor, 'records.read_all');
  if (steps.length === 0) return;
  requirePermission(ctx.actor, 'records.write');
  const all = flat(steps);
  if (all.some((s) => s.type === 'assign_lead')) requirePermission(ctx.actor, 'records.assign');
  if (all.some((s) => s.type === 'call_webhook')) requirePermission(ctx.actor, 'records.export');
}
const flat = (steps: Step[]): Step[] => steps.flatMap((s) => (s.type === 'if' ? [s, ...s.then, ...s.else] : [s]));
const problem = (message: string) => invalid(message, { fields: { steps: message } });

/** What can be checked now should not fail later, at night, for every lead. */
export async function checkAutomation(ctx: Ctx, input: Input): Promise<void> {
  assertManage(ctx, input.steps);
  leadFilter(input.conditions);
  if (input.trigger === 'schedule') checkCron(input.schedule ?? '');
  for (const step of flat(input.steps))
    switch (step.type) {
      case 'if':
        if (step.conditions.conditions.length === 0) throw problem('Add a condition to every "Only if" step');
        leadFilter(step.conditions);
        break;
      case 'assign_lead': {
        const found = await ctx.db.user.count({ where: { id: { in: step.userIds }, status: 'ACTIVE' } });
        if (found !== new Set(step.userIds).size) throw problem('Choose active people to assign leads to');
        break;
      }
      case 'change_stage':
        if (!(await ctx.db.leadStage.findFirst({ where: { id: step.stageId, isActive: true } })))
          throw problem('Choose a stage that is in use');
        break;
      case 'update_field':
        changeOf(step, (text) => text);
        break;
      case 'call_webhook':
        if (!isPublicHttps(step.url)) throw problem('The webhook needs a public https:// address');
    }
}

const out = (a: Automation, runs: { status: string; _count: number }[]): c.Automation => ({
  id: a.id,
  name: a.name,
  description: a.description,
  trigger: c.trigger.parse(a.trigger),
  schedule: a.schedule,
  conditions: c.filterGroup.parse(a.conditions),
  steps: stepList.parse(a.steps),
  isEnabled: a.isEnabled,
  lastRunAt: isoOrNull(a.lastRunAt),
  runCount: runs.reduce((sum, r) => sum + r._count, 0),
  failureCount: runs.find((r) => r.status === 'FAILED')?._count ?? 0,
});

export async function listAutomations(ctx: Ctx): Promise<c.Automation[]> {
  assertManage(ctx);
  const rows = await ctx.db.automation.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const runs = await ctx.db.automationExecution.groupBy({ by: ['automationId', 'status'], _count: true });
  return rows.map((a) =>
    out(
      a,
      runs.filter((r) => r.automationId === a.id),
    ),
  );
}

export async function getAutomation(ctx: Ctx, id: string): Promise<c.Automation> {
  assertManage(ctx);
  const row = await ctx.db.automation.findUnique({ where: { id } });
  if (!row) throw notFound('Automation');
  const runs = await ctx.db.automationExecution.groupBy({ by: ['status'], where: { automationId: id }, _count: true });
  return out(row, runs);
}

const nextRun = async (tx: Tx, a: { isEnabled: boolean; trigger: string; schedule?: string | null }) =>
  a.isEnabled && a.trigger === 'schedule' && a.schedule
    ? nextTick(a.schedule, (await settingsOf(tx)).timezone, new Date())
    : null;

export async function saveAutomation(ctx: Ctx, id: string | null, input: Input): Promise<c.Automation> {
  await checkAutomation(ctx, input);
  const saved = await ctx.db.$transaction(async (tx) => {
    const data = {
      ...input,
      savedById: ctx.actor.userId,
      schedule: input.trigger === 'schedule' ? input.schedule : null,
      nextRunAt: await nextRun(tx, input),
    };
    if (id && !(await tx.automation.findUnique({ where: { id } }))) throw notFound('Automation');
    const row = id
      ? await tx.automation.update({ where: { id }, data })
      : await tx.automation.create({ data: { ...data, createdById: ctx.actor.userId } });
    await addAudit(tx, ctx, id ? 'automation.updated' : 'automation.created', row.id, {
      name: row.name,
      isEnabled: row.isEnabled,
    });
    return row;
  });
  return getAutomation(ctx, saved.id);
}

export async function switchAutomation(ctx: Ctx, id: string, isEnabled: boolean): Promise<void> {
  const row = await getAutomation(ctx, id);
  // Turning it on is as much as saving it. Turning it off must always work.
  if (isEnabled) await checkAutomation(ctx, c.automationInput.parse(row));
  await ctx.db.$transaction(async (tx) => {
    await tx.automation.update({
      where: { id },
      data: {
        isEnabled,
        nextRunAt: await nextRun(tx, { ...row, isEnabled }),
        ...(isEnabled ? { savedById: ctx.actor.userId } : {}),
      },
    });
    await addAudit(tx, ctx, isEnabled ? 'automation.enabled' : 'automation.disabled', id, { name: row.name });
  });
}

export async function deleteAutomation(ctx: Ctx, id: string): Promise<void> {
  const { name } = await getAutomation(ctx, id);
  await ctx.db.$transaction(async (tx) => {
    await tx.automation.delete({ where: { id } });
    await addAudit(tx, ctx, 'automation.deleted', id, { name });
  });
}

export async function listExecutions(
  ctx: Ctx,
  id: string,
  q: { page: number; pageSize: number },
): Promise<c.Paged<c.Execution>> {
  await getAutomation(ctx, id);
  const where = { automationId: id };
  const [rows, total] = await Promise.all([
    ctx.db.automationExecution.findMany({
      where,
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.automationExecution.count({ where }),
  ]);
  const leads = await ctx.db.lead.findMany({
    where: { id: { in: rows.flatMap((r) => r.recordId ?? []) } },
    select: { id: true, fullName: true },
  });
  return {
    data: rows.map((r) => {
      const lead = leads.find((l) => l.id === r.recordId);
      return {
        id: r.id,
        status: r.status,
        record: lead ? { id: lead.id, name: lead.fullName } : null,
        log: logList.parse(r.log),
        error: r.error,
        startedAt: iso(r.startedAt),
        finishedAt: isoOrNull(r.finishedAt),
      };
    }),
    page: q.page,
    pageSize: q.pageSize,
    total,
  };
}

/** Continues a failed run at the step that failed. What was done before is not done again. */
export async function retryExecution(ctx: Ctx, automationId: string, id: string): Promise<void> {
  await getAutomation(ctx, automationId);
  const run = await ctx.db.automationExecution.findFirst({ where: { id, automationId } });
  if (!run) throw notFound('Failed run');
  // The run keeps its own steps, which can be others than those of the automation today.
  assertManage(ctx, stepList.parse(run.steps));
  await ctx.db.$transaction(async (tx) => {
    const { count } = await tx.automationExecution.updateMany({
      where: { id, automationId, status: 'FAILED' },
      data: {
        status: 'WAITING',
        resumeAt: new Date(),
        attempts: 0,
        error: null,
        finishedAt: null,
        authorizedById: ctx.actor.userId,
      },
    });
    if (count === 0) throw notFound('Failed run');
    await addAudit(tx, ctx, 'automation.retried', automationId, { run: id });
  });
}

// ───────────── Starting runs ─────────────

/** An automation can set off another, but not without end. */
const MAX_DEPTH = 5;

export interface TriggerEvent {
  id: string;
  type: string;
  entityId: string;
  depth: number;
  payload: unknown;
}
const withLead = z.object({ leadId: z.uuid().nullish() }).catch({});

async function leadOf(deps: Deps, event: TriggerEvent): Promise<string | null> {
  if (event.type.startsWith('lead.')) return event.entityId;
  if (event.type.startsWith('task.'))
    return (await deps.db.task.findUnique({ where: { id: event.entityId }, select: { leadId: true } }))?.leadId ?? null;
  return withLead.parse(event.payload).leadId ?? null;
}

const matching = (conditions: unknown): Prisma.LeadWhereInput => ({
  AND: [{ archivedAt: null }, leadFilter(c.filterGroup.parse(conditions))],
});

/** Starts every automation that waits for this event. An event that arrives twice starts nothing new. */
export async function startAutomations(deps: Deps, event: TriggerEvent, post?: PostPublic): Promise<void> {
  const automations = await deps.db.automation.findMany({ where: { trigger: event.type, isEnabled: true } });
  const leadId = automations.length > 0 ? await leadOf(deps, event) : null;
  if (!leadId) return;
  for (const a of automations) {
    if (!(await deps.db.lead.findFirst({ where: { AND: [{ id: leadId }, matching(a.conditions)] } }))) continue;
    const now = new Date();
    const stopped = event.depth >= MAX_DEPTH;
    await deps.db.automationExecution.createMany({
      data: [
        {
          automationId: a.id,
          eventKey: event.id,
          recordType: 'lead',
          recordId: leadId,
          steps: a.steps ?? [],
          authorizedById: a.savedById,
          depth: event.depth,
          resumeAt: now,
          status: stopped ? 'SKIPPED' : 'WAITING',
          error: stopped ? 'Stopped, because automations kept setting off each other' : null,
          finishedAt: stopped ? now : null,
        },
      ],
      skipDuplicates: true,
    });
    await deps.db.automation.update({ where: { id: a.id }, data: { lastRunAt: now } });
  }
  const runs = await deps.db.automationExecution.findMany({
    where: { eventKey: event.id, status: { in: ['WAITING', 'RUNNING'] } },
    select: { id: true },
  });
  for (const { id } of runs) await runExecution(deps, id, post);
}

/** Starts scheduled automations whose time has come, once for each matching lead. */
export async function startScheduled(deps: Deps, now = new Date()): Promise<number> {
  const due = await deps.db.automation.findMany({
    where: { trigger: 'schedule', isEnabled: true, nextRunAt: { lte: now } },
  });
  for (const a of due) {
    const tick = a.nextRunAt?.toISOString();
    const leads = await deps.db.lead.findMany({ where: matching(a.conditions), select: { id: true } });
    for (let i = 0; i < leads.length; i += 1000)
      await deps.db.automationExecution.createMany({
        data: leads.slice(i, i + 1000).map(({ id }) => ({
          automationId: a.id,
          eventKey: `${tick}:${id}`,
          recordType: 'lead',
          recordId: id,
          steps: a.steps ?? [],
          authorizedById: a.savedById,
          status: 'WAITING' as const,
          resumeAt: now,
        })),
        skipDuplicates: true,
      });
    // Last, so stopping halfway repeats the tick. The keys above keep that from starting anything twice.
    await deps.db.automation.updateMany({
      where: { id: a.id, nextRunAt: a.nextRunAt },
      data: { lastRunAt: now, nextRunAt: await nextRun(deps.db, a) },
    });
  }
  return due.length;
}

/** Runs whose wait is over, and those whose worker stopped halfway. */
export async function dueExecutions(deps: Deps, now = new Date()): Promise<string[]> {
  const rows = await deps.db.automationExecution.findMany({
    where: { status: { in: ['WAITING', 'RUNNING'] }, resumeAt: { lte: now } },
    orderBy: { resumeAt: 'asc' },
    take: 500,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

// ───────────── Running ─────────────

const LEASE = 5 * 60_000;
const ATTEMPTS = 5;
type Outcome = { outcome: 'done' | 'skipped'; detail?: string; branch?: Step[]; wait?: number };
const done = (detail?: string): Outcome => ({ outcome: 'done', detail });
const skipped = (detail: string): Outcome => ({ outcome: 'skipped', detail });

const forRun = { owner: true, stage: true, source: true, campaign: true } satisfies Prisma.LeadInclude;
interface Run {
  id: string;
  automationId: string;
}
type RunLead = Prisma.LeadGetPayload<{ include: typeof forRun }>;

/** Does the steps of one run until it ends, waits or fails. Never throws for a problem of the run itself. */
export async function runExecution(deps: Deps, id: string, post: PostPublic = postPublic): Promise<void> {
  const lease = () => new Date(Date.now() + LEASE);
  const { count } = await deps.db.automationExecution.updateMany({
    where: { id, status: { in: ['WAITING', 'RUNNING'] }, resumeAt: { lte: new Date() } },
    data: { status: 'RUNNING', resumeAt: lease() },
  });
  if (count === 0) return;
  for (;;) {
    const run = await deps.db.automationExecution.findUnique({ where: { id }, include: { automation: true } });
    if (run?.status !== 'RUNNING') return;
    const { automation, currentStep } = run;
    const steps = stepList.parse(run.steps);
    const step = steps[currentStep];
    const log = logList.parse(run.log);
    const entry = (outcome: string, detail?: string) =>
      step ? [...log, { step: step.type, outcome, detail, at: iso(new Date()) }] : log;
    /** Only this step's run is changed, so a worker that was given up on cannot disturb the next one. */
    const save = (tx: Tx, data: Prisma.AutomationExecutionUpdateManyMutationInput) =>
      tx.automationExecution.updateMany({ where: { id, status: 'RUNNING', currentStep }, data });
    const finish = (status: 'SUCCEEDED' | 'SKIPPED' | 'FAILED', error: string | null = null, list = log) =>
      deps.db.$transaction(async (tx) => {
        const { count } = await save(tx, { status, error, log: list, finishedAt: new Date(), resumeAt: null });
        if (status === 'FAILED' && count > 0)
          await addAudit(tx, { ...deps, actor: SYSTEM_ACTOR }, 'error.automation_failed', id, {
            message: error ?? 'No reason was given',
            automation: automation.name,
          });
      });

    if (!step) return void (await finish('SUCCEEDED'));
    if (!automation.isEnabled) return void (await finish('SKIPPED', 'The automation was turned off'));
    // Few rights, whoever built it: no deleting, no exporting, no settings.
    const actor: Actor = {
      userId: null,
      name: automation.name,
      permissions: new Set(['records.read_all', 'records.write', 'records.assign']),
      via: automation.name,
    };
    const ctx: Ctx = { ...deps, actor, depth: run.depth + 1 };
    const read = (tx: Tx) =>
      tx.lead.findFirst({ where: { id: run.recordId ?? '', archivedAt: null }, include: forRun });
    try {
      const before = await read(deps.db);
      if (!before) return void (await finish('SKIPPED', 'The lead was archived or deleted'));
      // These two reach outside this transaction. Both are safe to repeat.
      const early =
        step.type === 'call_webhook'
          ? await callWebhook(deps, ctx, step, run, before, post)
          : step.type === 'start_conversion'
            ? await conversion(deps, before.id, step.milestone)
            : null;
      const waits = await deps.db.$transaction(async (tx) => {
        const claimed = await save(tx, { currentStep: currentStep + 1, attempts: 0, resumeAt: lease() });
        if (claimed.count === 0) return true;
        const lead = await read(tx);
        const result = early ?? (lead ? await act(tx, ctx, step, lead, run) : skipped('The lead is gone'));
        await tx.automationExecution.update({
          where: { id },
          data: {
            log: entry(result.outcome, result.detail),
            ...(result.branch
              ? { steps: [...steps.slice(0, currentStep + 1), ...result.branch, ...steps.slice(currentStep + 1)] }
              : {}),
            ...(result.wait ? { status: 'WAITING', resumeAt: new Date(Date.now() + result.wait * 60_000) } : {}),
          },
        });
        return !!result.wait;
      });
      if (waits) return;
    } catch (error) {
      const known = error instanceof DomainError || error instanceof ProviderError;
      const final = error instanceof DomainError || (error instanceof ProviderError && !error.canRetry);
      const message = known ? error.message : 'Something went wrong on our side';
      const attempts = run.attempts + 1;
      if (final || attempts >= ATTEMPTS) return void (await finish('FAILED', message, entry('failed', message)));
      await save(deps.db, {
        status: 'WAITING',
        attempts,
        resumeAt: new Date(Date.now() + 30_000 * 2 ** attempts),
        log: entry('will try again', message),
      });
      return;
    }
  }
}

export const FILL: Record<string, (lead: RunLead) => string | null | undefined> = {
  'lead.fullName': (l) => l.fullName,
  'lead.company': (l) => l.company,
  'lead.email': (l) => l.email,
  'lead.phone': (l) => l.phone,
  'owner.name': (l) => l.owner?.name,
};
/** Fills in names from a fixed list. A text is never run as code. */
const fill = (text: string, lead: RunLead) =>
  text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) =>
    Object.hasOwn(FILL, key) ? (FILL[key]?.(lead) ?? '') : '',
  );

/** The change a step makes, checked by the same rules as the form. */
function changeOf({ field, value }: Action<'update_field'>, text: (raw: string) => string) {
  const isNumber = field === 'dealValue' || field === 'followUpAt';
  const given = value === '' || value === null ? null : isNumber ? Number(value) : text(String(value));
  const days = field === 'followUpAt' && given !== null ? Number(given) : null;
  if (days !== null && !(days >= 0 && days <= 3650)) throw problem('Enter the days until the follow-up, up to 3650');
  const parsed = c.updateLeadInput.safeParse({
    [field]: days === null ? given : iso(new Date(Date.now() + days * 86_400_000)),
  });
  if (!parsed.success) throw problem('Check the new value of the field');
  return parsed.data;
}

/** Whether another run of this automation just wrote to the lead. Stops two programs answering each other. */
async function wroteLately(tx: Tx, run: Run, leadId: string): Promise<boolean> {
  // Two runs at the same moment decide one after the other.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email:${run.automationId}:${leadId}`}, 0))`;
  const since = new Date(Date.now() - 86_400_000);
  const others = await tx.automationExecution.findMany({
    where: {
      automationId: run.automationId,
      recordId: leadId,
      id: { not: run.id },
      OR: [{ finishedAt: null }, { finishedAt: { gt: since } }],
    },
    select: { log: true },
  });
  return others.some((r) =>
    logList.parse(r.log).some((l) => l.step === 'send_email' && l.outcome === 'done' && new Date(l.at) > since),
  );
}

async function act(tx: Tx, ctx: Ctx, step: Step, lead: RunLead, run: Run): Promise<Outcome> {
  const text = (raw: string, max: number) => fill(raw, lead).trim().slice(0, max);
  switch (step.type) {
    case 'if': {
      const found = await tx.lead.findFirst({ where: { AND: [{ id: lead.id }, leadFilter(step.conditions)] } });
      return {
        outcome: 'done',
        detail: found ? 'It matched' : 'It did not match',
        branch: found ? step.then : step.else,
      };
    }
    case 'delay':
      return { outcome: 'done', wait: step.minutes };
    case 'assign_lead': {
      const userId = step.mode === 'user' ? step.userIds[0] : await nextInTurn(tx, run.automationId, step.userIds);
      if (!userId) throw invalid('None of the chosen people is active');
      await assignLeadIn(tx, ctx, lead.id, userId);
      return done((await tx.user.findUnique({ where: { id: userId } }))?.name);
    }
    case 'update_field':
      await updateLeadIn(
        tx,
        ctx,
        lead.id,
        changeOf(step, (raw) => fill(raw, lead)),
      );
      return done();
    case 'change_stage':
      if (lead.stageId === step.stageId) return skipped('It is already in this stage');
      await moveLeadIn(tx, ctx, lead.id, { stageId: step.stageId });
      return done((await tx.leadStage.findUnique({ where: { id: step.stageId } }))?.name);
    case 'create_task': {
      const input = c.createTaskInput.parse({
        title: text(step.title, 200) || 'Follow up',
        description: step.description && text(step.description, 2000),
        priority: step.priority,
        dueAt: iso(new Date(Date.now() + step.dueInHours * 3_600_000)),
        // Someone whose account is off cannot be given work. The task is then open to everyone.
        assigneeId: lead.owner?.status === 'ACTIVE' ? lead.owner.id : null,
        leadId: lead.id,
      });
      await createTaskIn(tx, ctx, input);
      return done(input.title);
    }
    case 'send_email': {
      if (!lead.email) return skipped('The lead has no email address');
      if (lead.owner?.status !== 'ACTIVE') throw invalid('Nobody is assigned whose mailbox could send this');
      if (!lead.owner.automatedEmail)
        throw invalid(`${lead.owner.name} has not allowed automations to send from their mailbox`);
      if (await wroteLately(tx, run, lead.id)) return skipped('This automation wrote to them in the last 24 hours');
      const as: Actor = {
        userId: lead.owner.id,
        name: lead.owner.name,
        permissions: new Set(['records.write']),
        via: ctx.actor.via,
      };
      const input = c.composeInput.parse({
        leadId: lead.id,
        to: [lead.email],
        subject: text(step.subject, 300).replace(/\s+/g, ' '),
        body: text(step.body, 20_000),
        send: true,
      });
      await composeEmailIn(tx, { ...ctx, actor: as }, input);
      return done();
    }
    case 'send_notification': {
      const to =
        step.to === 'owner'
          ? [lead.ownerId]
          : (await tx.user.findMany({ where: { status: 'ACTIVE', role: { key: 'manager' } } })).map((u) => u.id);
      if (!to.some(Boolean)) return skipped(step.to === 'owner' ? 'Nobody is assigned' : 'There are no managers');
      await notify(tx, ctx, to, { type: 'automation', title: text(step.title, 200), link: `/leads/${lead.id}` });
      return done();
    }
    case 'create_activity':
      await addActivity(tx, ctx, { type: 'automation.note', summary: text(step.summary, 500), leadId: lead.id });
      return done();
    // Done before the transaction.
    case 'call_webhook':
    case 'start_conversion':
      return done();
  }
}

/** Whoever has waited longest for a lead is next. Two leads at the same moment go to two people. */
async function nextInTurn(tx: Tx, automationId: string, userIds: string[]): Promise<string | undefined> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`turns:${automationId}`}, 0))`;
  const active = await tx.user.findMany({ where: { id: { in: userIds }, status: 'ACTIVE' }, select: { id: true } });
  const last = await tx.leadAssignment.groupBy({
    by: ['userId'],
    where: { userId: { in: userIds } },
    _max: { assignedAt: true },
  });
  const since = (id: string) => last.find((l) => l.userId === id)?._max.assignedAt?.getTime() ?? 0;
  return userIds.filter((id) => active.some((u) => u.id === id)).sort((a, b) => since(a) - since(b))[0];
}

async function conversion(deps: Deps, leadId: string, milestone: Milestone): Promise<Outcome> {
  return (await startConversion(deps, leadId, milestone))
    ? done()
    : skipped('The lead has not reached this point, or conversions are not set up for it');
}

/** Sent at least once. The delivery ID stays the same, so the receiver can recognise a repeat. */
async function callWebhook(
  deps: Deps,
  ctx: Ctx,
  { url }: Action<'call_webhook'>,
  run: AutomationExecution & { automation: Automation },
  lead: RunLead,
  post: PostPublic,
): Promise<Outcome> {
  const author = run.authorizedById ? await actorForUser(deps, run.authorizedById) : null;
  const needed = ['automations.manage', 'records.read_all', 'records.export'] as const;
  if (!author || !needed.every((p) => can(author, p)))
    throw conflict('Whoever saved this automation may no longer send leads out. Someone who may has to save it again');
  const open = { executionId: run.id, url, status: { in: ['pending', 'failed'] } };
  const delivery =
    (await deps.db.webhookDelivery.findFirst({ where: open })) ??
    (await deps.db.webhookDelivery.create({ data: { executionId: run.id, url } }));
  const save = (data: Prisma.WebhookDeliveryUpdateInput) =>
    deps.db.webhookDelivery.update({ where: { id: delivery.id }, data: { ...data, attempts: { increment: 1 } } });
  const body = {
    trigger: run.automation.trigger,
    automation: { id: run.automation.id, name: run.automation.name },
    startedAt: iso(run.startedAt),
    lead: {
      id: lead.id,
      number: lead.number,
      fullName: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      company: lead.company,
      jobTitle: lead.jobTitle,
      stage: lead.stage.name,
      owner: lead.owner?.name ?? null,
      source: lead.source?.name ?? null,
      campaign: lead.campaign?.name ?? null,
      dealValue: lead.dealValue?.toNumber() ?? null,
      currency: lead.currency,
    },
  };
  // First, so that no lead leaves without a line in the audit log.
  await addAudit(deps.db, ctx, 'automation.lead_sent', lead.id, { host: new URL(url).hostname, run: run.id });
  try {
    const status = await post(url, body, { 'x-pentacrm-delivery': `${run.id}-${run.currentStep}` });
    await save({ status: 'delivered', responseStatus: status, deliveredAt: new Date(), error: null });
    return done(`${new URL(url).hostname} answered with status ${status}`);
  } catch (error) {
    if (error instanceof ProviderError)
      await save({ status: 'failed', responseStatus: error.details.status, error: error.message });
    throw error;
  }
}
