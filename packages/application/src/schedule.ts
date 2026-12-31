/** Repeating times, and the reports people asked to be told about. */
import { REPORTS, type ReportFrequency, type ReportKey, type ReportSchedule } from '@pentacrm/contracts';
import * as c from '@pentacrm/contracts';
import { DomainError, SYSTEM_ACTOR, addDays, dayIn, invalid } from '@pentacrm/domain';
import { CronExpressionParser } from 'cron-parser';
import { actorForUser } from './auth';
import { addAudit, notify, requireUser, settingsOf, type Ctx, type Deps } from './context';
import { getReport } from './insights';

export const nextTick = (cron: string, tz: string, after: Date): Date =>
  CronExpressionParser.parse(cron, { tz, currentDate: after }).next().toDate();

export function checkCron(cron: string): void {
  const wrong = (message: string) => invalid(message, { fields: { schedule: message } });
  let times: number[];
  try {
    // Six fields would mean seconds.
    if (cron.trim().split(/\s+/).length !== 5) throw new Error('fields');
    const ticks = CronExpressionParser.parse(cron, { tz: 'UTC' });
    times = Array.from({ length: 60 }, () => ticks.next().getTime());
  } catch {
    throw wrong('This schedule is not valid');
  }
  if (times.some((t, i) => i > 0 && t - (times[i - 1] ?? 0) < 15 * 60_000))
    throw wrong('A schedule can run at most every 15 minutes');
}

const EVERY: Record<ReportFrequency, string> = { DAILY: '0 8 * * *', WEEKLY: '0 8 * * 1', MONTHLY: '0 8 1 * *' };

export async function listReportSchedules(ctx: Ctx): Promise<ReportSchedule[]> {
  const rows = await ctx.db.reportSchedule.findMany({ where: { userId: requireUser(ctx) } });
  return rows.map((r) => c.reportSchedule.parse(r));
}

export async function setReportSchedule(ctx: Ctx, report: ReportKey, frequency: ReportFrequency | null) {
  const userId = requireUser(ctx);
  if (!frequency)
    return ctx.db.$transaction(async (tx) => {
      const { count } = await tx.reportSchedule.deleteMany({ where: { userId, report } });
      if (count > 0) await addAudit(tx, ctx, 'report.schedule_removed', null, { report });
    });
  // Refuses a report this person may not open.
  await getReport(ctx, report, { range: 'today' });
  const { timezone } = await settingsOf(ctx.db);
  const data = { frequency, nextRunAt: nextTick(EVERY[frequency], timezone, new Date()) };
  await ctx.db.$transaction(async (tx) => {
    await tx.reportSchedule.upsert({
      where: { userId_report: { userId, report } },
      create: { userId, report, ...data },
      update: data,
    });
    await addAudit(tx, ctx, 'report.scheduled', null, { report, frequency });
  });
}

/** The finished period before a tick: yesterday, the last seven days, or last month. */
function periodBefore(frequency: ReportFrequency, today: string) {
  const to = addDays(today, -1);
  if (frequency === 'MONTHLY') {
    const last = addDays(`${today.slice(0, 8)}01`, -1);
    return { from: `${last.slice(0, 8)}01`, to: last };
  }
  return { from: frequency === 'WEEKLY' ? addDays(today, -7) : to, to };
}

/** Tells people that a report is ready. It is counted with their access at this moment. */
export async function sendReports(deps: Deps, now = new Date()): Promise<number> {
  const due = await deps.db.reportSchedule.findMany({ where: { nextRunAt: { lte: now } }, take: 500 });
  if (due.length === 0) return 0;
  const { timezone } = await settingsOf(deps.db);
  for (const row of due) {
    const { report: key, frequency } = c.reportSchedule.parse(row);
    const period = periodBefore(frequency, dayIn(row.nextRunAt, timezone));
    const actor = await actorForUser(deps, row.userId);
    const report = actor
      ? await getReport({ ...deps, actor }, key, { range: 'custom', ...period }).catch((error: unknown) => {
          // Their role no longer includes this report.
          if (error instanceof DomainError) return null;
          throw error;
        })
      : null;
    await deps.db.$transaction(async (tx) => {
      const { count } = await tx.reportSchedule.updateMany({
        where: { id: row.id, nextRunAt: row.nextRunAt },
        data: { nextRunAt: nextTick(EVERY[frequency], timezone, now) },
      });
      if (count === 0 || !report) return;
      const column = report.columns.find((col) => col.type === 'number');
      const total = column && report.rows.reduce((sum, r) => sum + Number(r[column.key] ?? 0), 0);
      await notify(tx, { ...deps, actor: SYSTEM_ACTOR }, [row.userId], {
        type: 'report.ready',
        title: `Your ${frequency.toLowerCase()} report is ready: ${REPORTS[key]}`,
        body: column ? `${column.label}: ${total}. ${period.from} to ${period.to}` : null,
        link: `/reports?report=${key}&range=custom&from=${period.from}&to=${period.to}`,
        dedupeKey: `report:${row.id}:${row.nextRunAt.toISOString()}`,
      });
    });
  }
  return due.length;
}
