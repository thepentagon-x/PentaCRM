/** Dashboard and reports. Everything is counted by PostgreSQL from the records the actor may see. */
import { REPORTS, type Dashboard, type Report, type ReportBucket, type ReportKey } from '@pentacrm/contracts';
import * as contracts from '@pentacrm/contracts';
import type * as c from '@pentacrm/contracts';
import { Prisma } from '@pentacrm/database';
import {
  CLOSED_CATEGORIES,
  addDays,
  can,
  dayIn,
  requirePermission,
  resolveRange,
  startOfDay,
  type DateRange,
} from '@pentacrm/domain';
import type { z } from 'zod';
import { cached } from './cache';
import { iso, ownScope, requireUser, settingsOf, type Ctx } from './context';

type RangeInput = z.output<typeof c.rangeQuery>;
const { sql } = Prisma;

/** Whose records are counted. People without wider access always get their own, whatever they ask for. */
const ownerOf = (ctx: Ctx, input: RangeInput) => ownScope(ctx).ownerId ?? input.ownerId;
const owned = (table: 'l' | 'd', ownerId: string | undefined) =>
  ownerId ? sql`AND ${Prisma.raw(table)}."ownerId" = ${ownerId}::uuid` : Prisma.empty;

/**
 * One row for each thing that happened in the period:
 * - lead: an enquiry arrived. lead_qualified and lead_won say what has become of those same leads.
 * - contacted, qualified, meeting: a lead first reached that point.
 * - won, lost: a lead was closed and still is.
 * - revenue: a deal was won, or a lead was won that has no deals. Never both for one lead.
 * Archived records are left out, so a repeat enquiry is not counted twice.
 */
function facts(range: DateRange, ownerId: string | undefined, currency: string) {
  const within = (column: string) =>
    sql`${Prisma.raw(column)} >= ${range.from} AND ${Prisma.raw(column)} < ${range.to}`;
  const mine = owned('l', ownerId);
  const milestone = (kind: string, column: string, extra = Prisma.empty) => sql`
    SELECT ${kind}, l."ownerId", l."sourceId", l."campaignId", ${Prisma.raw(`l."${column}"`)}, 0::numeric
    FROM l WHERE ${within(`l."${column}"`)} ${extra}`;
  return sql`
    WITH l AS (
      SELECT l.*, s.category FROM "Lead" l JOIN "LeadStage" s ON s.id = l."stageId"
      WHERE l."archivedAt" IS NULL ${mine}
    ), facts(kind, "ownerId", "sourceId", "campaignId", at, amount) AS (
      ${milestone('lead', 'enquiredAt')}
      UNION ALL ${milestone('lead_qualified', 'enquiredAt', sql`AND l."qualifiedAt" IS NOT NULL`)}
      UNION ALL ${milestone('lead_won', 'enquiredAt', sql`AND l.category = 'WON'`)}
      UNION ALL ${milestone('contacted', 'contactedAt')}
      UNION ALL ${milestone('qualified', 'qualifiedAt')}
      UNION ALL ${milestone('meeting', 'meetingAt')}
      UNION ALL ${milestone('won', 'wonAt', sql`AND l.category = 'WON'`)}
      UNION ALL ${milestone('lost', 'lostAt', sql`AND l.category = 'LOST'`)}
      UNION ALL
      SELECT 'revenue', l."ownerId", l."sourceId", l."campaignId", l."wonAt", l."dealValue"
      FROM l
      WHERE l.category = 'WON' AND l.currency = ${currency} AND l."dealValue" IS NOT NULL AND ${within('l."wonAt"')}
        AND NOT EXISTS (SELECT 1 FROM "Deal" d WHERE d."leadId" = l.id AND d."archivedAt" IS NULL)
      UNION ALL
      SELECT 'revenue', d."ownerId", o."sourceId", o."campaignId", d."closedAt", d.value
      FROM "Deal" d JOIN "DealStage" s ON s.id = d."stageId" LEFT JOIN "Lead" o ON o.id = d."leadId"
      WHERE d."archivedAt" IS NULL AND s.category = 'WON' AND d.currency = ${currency} AND d.value IS NOT NULL
        AND ${within('d."closedAt"')} ${owned('d', ownerId)}
    )`;
}

type Kind = 'lead' | 'lead_qualified' | 'lead_won' | 'contacted' | 'qualified' | 'meeting' | 'won' | 'lost' | 'revenue';
interface Group {
  key: string | null;
  kind: Kind;
  n: number;
  amount: number;
}
type Counts = Record<Kind, number>;
const none = (): Counts => ({
  lead: 0,
  lead_qualified: 0,
  lead_won: 0,
  contacted: 0,
  qualified: 0,
  meeting: 0,
  won: 0,
  lost: 0,
  revenue: 0,
});

/** Counts by one column of the facts, or in total. */
async function count(
  ctx: Ctx,
  source: Prisma.Sql,
  by: 'ownerId' | 'sourceId' | 'campaignId' | 'day' | null,
  timezone = 'UTC',
): Promise<Map<string | null, Counts>> {
  const key =
    by === null
      ? sql`NULL::text`
      : by === 'day'
        ? sql`to_char(at AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`
        : sql`${Prisma.raw(`"${by}"`)}::text`;
  const rows = await ctx.db.$queryRaw<Group[]>`
    ${source}
    SELECT key, kind, count(*)::int AS n, coalesce(sum(amount), 0)::float8 AS amount
    FROM (SELECT ${key} AS key, kind, amount FROM facts) f GROUP BY key, kind`;
  const result = new Map<string | null, Counts>();
  for (const r of rows) {
    const counts = result.get(r.key) ?? none();
    counts[r.kind] = r.kind === 'revenue' ? r.amount : r.n;
    result.set(r.key, counts);
  }
  return result;
}

const rate = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

/** Groups with their names, largest first. */
async function named(ctx: Ctx, groups: Map<string | null, Counts>, kind: 'user' | 'leadSource' | 'campaign') {
  const ids = [...groups.keys()].filter((k): k is string => k !== null);
  const where = { where: { id: { in: ids } }, select: { id: true, name: true } };
  const rows = await (kind === 'user'
    ? ctx.db.user.findMany(where)
    : kind === 'leadSource'
      ? ctx.db.leadSource.findMany(where)
      : ctx.db.campaign.findMany(where));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  const blank = { user: 'Not assigned', leadSource: 'No source', campaign: 'No campaign' }[kind];
  return [...groups]
    .map(([key, counts]) => ({ key: key ?? 'none', label: (key && names.get(key)) ?? blank, counts }))
    .sort(
      (a, b) => b.counts.lead - a.counts.lead || b.counts.revenue - a.counts.revenue || a.label.localeCompare(b.label),
    );
}
const buckets = (rows: Awaited<ReturnType<typeof named>>, limit = 8): ReportBucket[] =>
  rows.slice(0, limit).map(({ key, label, counts }) => ({
    key,
    label,
    leads: counts.lead,
    qualified: counts.qualified,
    won: counts.won,
    revenue: counts.revenue,
  }));

/** Kept for a few seconds under the person and what they may see. Their own changes show at once. */
export const getDashboard = (ctx: Ctx, input: RangeInput): Promise<Dashboard> =>
  cached(
    ctx,
    `user:${requireUser(ctx)}`,
    ['dashboard', input, [...ctx.actor.permissions].sort()],
    15,
    contracts.dashboard,
    () => loadDashboard(ctx, input),
  );

async function loadDashboard(ctx: Ctx, input: RangeInput): Promise<Dashboard> {
  const { defaultCurrency: currency, timezone } = await settingsOf(ctx.db);
  const now = new Date();
  const range = resolveRange(input, now, timezone);
  const ownerId = ownerOf(ctx, input);
  const own = ownerId ? { ownerId } : {};
  const current = facts(range, ownerId, currency);
  const openLeads = { ...own, archivedAt: null, stage: { category: { notIn: [...CLOSED_CATEGORIES] } } };
  const endOfToday = startOfDay(addDays(dayIn(now, timezone), 1), timezone);

  const [total, before, days, sources, campaigns, team, stages, totalLeads, deals, need, overdue, followUps, foreign] =
    await Promise.all([
      count(ctx, current, null),
      count(ctx, facts(range.previous, ownerId, currency), null),
      count(ctx, current, 'day', timezone),
      count(ctx, current, 'sourceId'),
      count(ctx, current, 'campaignId'),
      can(ctx.actor, 'reports.team') ? count(ctx, current, 'ownerId') : new Map<string | null, Counts>(),
      ctx.db.leadStage.findMany({
        where: { isActive: true },
        orderBy: { position: 'asc' },
        include: { _count: { select: { leads: { where: { ...own, archivedAt: null } } } } },
      }),
      ctx.db.lead.count({ where: { ...own, archivedAt: null } }),
      ctx.db.deal.groupBy({
        by: ['currency'],
        where: { ...own, archivedAt: null, stage: { category: { notIn: [...CLOSED_CATEGORIES] } } },
        _count: true,
        _sum: { value: true },
      }),
      ctx.db.lead.count({ where: { ...openLeads, followUpAt: { lt: endOfToday } } }),
      ctx.db.lead.count({ where: { ...openLeads, followUpAt: { lt: now } } }),
      ctx.db.lead.findMany({
        where: { ...openLeads, followUpAt: { not: null } },
        orderBy: [{ followUpAt: 'asc' }, { id: 'asc' }],
        take: 8,
        select: { id: true, fullName: true, followUpAt: true, owner: { select: { name: true } } },
      }),
      ctx.db.$queryRaw<{ currency: string }[]>`
        SELECT DISTINCT currency FROM (
          SELECT l.currency FROM "Lead" l WHERE l."archivedAt" IS NULL AND l."dealValue" IS NOT NULL ${owned('l', ownerId)}
          UNION SELECT d.currency FROM "Deal" d WHERE d."archivedAt" IS NULL AND d.value IS NOT NULL ${owned('d', ownerId)}
        ) x WHERE currency <> ${currency} ORDER BY 1`,
    ]);
  const t = total.get(null) ?? none();
  const p = before.get(null) ?? none();
  const trend: Dashboard['trend'] = [];
  const last = dayIn(new Date(range.to.getTime() - 1), timezone);
  // ponytail: at most two years of daily points; group by month if longer periods are needed.
  for (let day = dayIn(range.from, timezone); day <= last && trend.length < 732; day = addDays(day, 1)) {
    const d = days.get(day);
    trend.push({ date: day, leads: d?.lead ?? 0, qualified: d?.qualified ?? 0, won: d?.won ?? 0 });
  }
  return {
    range: { from: iso(range.from), to: iso(new Date(range.to.getTime() - 1)) },
    currency,
    totals: {
      totalLeads,
      newLeads: t.lead,
      contacted: t.contacted,
      qualified: t.qualified,
      meetings: t.meeting,
      won: t.won,
      lost: t.lost,
      openDeals: deals.reduce((sum, d) => sum + d._count, 0),
      pipelineValue: deals.find((d) => d.currency === currency)?._sum.value?.toNumber() ?? 0,
      wonRevenue: t.revenue,
      qualifiedRate: rate(t.lead_qualified, t.lead),
      wonRate: rate(t.lead_won, t.lead),
      needFollowUp: need,
      overdueFollowUps: overdue,
    },
    previous: { newLeads: p.lead, qualified: p.qualified, won: p.won, wonRevenue: p.revenue },
    otherCurrencies: foreign.map((f) => f.currency),
    trend,
    stages: stages.map((s) => ({ id: s.id, name: s.name, color: s.color, count: s._count.leads })),
    sources: buckets(await named(ctx, sources, 'leadSource')),
    campaigns: buckets(await named(ctx, campaigns, 'campaign')),
    team: buckets(await named(ctx, team, 'user'), 20),
    followUps: followUps.flatMap((l) =>
      l.followUpAt
        ? [
            {
              id: l.id,
              name: l.fullName,
              owner: l.owner?.name ?? null,
              followUpAt: iso(l.followUpAt),
              isOverdue: l.followUpAt < now,
            },
          ]
        : [],
    ),
  };
}

// ───────────── Reports ─────────────

type Table = Pick<Report, 'columns' | 'rows'>;
type Column = Report['columns'][number];
const text = (key: string, label: string): Column => ({ key, label, type: 'text' });
const num = (key: string, label: string): Column => ({ key, label, type: 'number' });
const pct = (key: string, label: string): Column => ({ key, label, type: 'percent' });
const cash = (key: string, label: string): Column => ({ key, label, type: 'money' });

export async function getReport(ctx: Ctx, key: ReportKey, input: RangeInput): Promise<Report> {
  if (key === 'team' || key === 'assignments') requirePermission(ctx.actor, 'reports.team');
  if (key === 'conversions') requirePermission(ctx.actor, 'conversions.view');
  const { defaultCurrency: currency, timezone } = await settingsOf(ctx.db);
  const range = resolveRange(input, new Date(), timezone);
  const ownerId = ownerOf(ctx, input);
  const source = facts(range, ownerId, currency);
  const inRange = { gte: range.from, lt: range.to };
  const own = ownerId ? { ownerId } : {};

  const quality = async (by: 'sourceId' | 'campaignId', label: string): Promise<Table> => ({
    columns: [
      text('name', label),
      num('leads', 'Leads'),
      num('qualified', 'Qualified'),
      pct('qualifiedRate', 'Leads that qualify'),
      num('won', 'Won'),
      num('lost', 'Lost'),
      pct('wonRate', 'Leads that are won'),
      cash('revenue', 'Won revenue'),
    ],
    rows: (await named(ctx, await count(ctx, source, by), by === 'sourceId' ? 'leadSource' : 'campaign')).map(
      ({ label: name, counts: n }) => ({
        name,
        leads: n.lead,
        qualified: n.qualified,
        qualifiedRate: rate(n.lead_qualified, n.lead),
        won: n.won,
        lost: n.lost,
        wonRate: rate(n.lead_won, n.lead),
        revenue: n.revenue,
      }),
    ),
  });

  const build: Record<ReportKey, () => Promise<Table>> = {
    sources: () => quality('sourceId', 'Source'),
    campaigns: () => quality('campaignId', 'Campaign'),
    stages: async () => {
      const stages = await ctx.db.leadStage.findMany({ orderBy: { position: 'asc' } });
      const where = { ...own, archivedAt: null, enquiredAt: inRange };
      const [counts, values] = await Promise.all([
        ctx.db.lead.groupBy({ by: ['stageId'], where, _count: true }),
        ctx.db.lead.groupBy({ by: ['stageId'], where: { ...where, currency }, _sum: { dealValue: true } }),
      ]);
      const total = counts.reduce((sum, r) => sum + r._count, 0);
      return {
        columns: [
          text('name', 'Current stage'),
          num('leads', 'Leads'),
          pct('share', 'Share'),
          cash('value', 'Deal value'),
        ],
        rows: stages
          .map((s) => {
            const leads = counts.find((r) => r.stageId === s.id)?._count ?? 0;
            const value = values.find((r) => r.stageId === s.id)?._sum.dealValue?.toNumber() ?? 0;
            return { name: s.name, leads, share: rate(leads, total), value, isActive: s.isActive };
          })
          .filter((r) => r.isActive || r.leads > 0)
          .map(({ isActive: _, ...row }) => row),
      };
    },
    team: async () => {
      const [people, tasks, calls] = await Promise.all([
        count(ctx, source, 'ownerId').then((g) => named(ctx, g, 'user')),
        ctx.db.task.groupBy({ by: ['assigneeId'], where: { completedAt: inRange, status: 'DONE' }, _count: true }),
        ctx.db.callLog.groupBy({ by: ['userId'], where: { startedAt: inRange }, _count: true }),
      ]);
      return {
        columns: [
          text('name', 'Person'),
          num('leads', 'New leads'),
          num('contacted', 'Contacted'),
          num('qualified', 'Qualified'),
          num('won', 'Won'),
          num('lost', 'Lost'),
          pct('wonRate', 'Leads that are won'),
          cash('revenue', 'Won revenue'),
          num('tasks', 'Tasks done'),
          num('calls', 'Calls'),
        ],
        rows: people.map(({ key: id, label: name, counts: n }) => ({
          name,
          leads: n.lead,
          contacted: n.contacted,
          qualified: n.qualified,
          won: n.won,
          lost: n.lost,
          wonRate: rate(n.lead_won, n.lead),
          revenue: n.revenue,
          tasks: tasks.find((t) => t.assigneeId === id)?._count ?? 0,
          calls: calls.find((r) => r.userId === id)?._count ?? 0,
        })),
      };
    },
    assignments: async () => {
      const [people, received, open, untouched] = await Promise.all([
        ctx.db.user.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        ctx.db.leadAssignment.groupBy({
          by: ['userId'],
          where: { assignedAt: inRange, lead: { ...own, archivedAt: null } },
          _count: true,
        }),
        ctx.db.lead.groupBy({
          by: ['ownerId'],
          where: { ...own, archivedAt: null, stage: { category: { notIn: [...CLOSED_CATEGORIES] } } },
          _count: true,
        }),
        ctx.db.lead.groupBy({
          by: ['ownerId'],
          where: {
            ...own,
            archivedAt: null,
            contactedAt: null,
            qualifiedAt: null,
            stage: { category: { notIn: [...CLOSED_CATEGORIES] } },
          },
          _count: true,
        }),
      ]);
      const rows = [...people, { id: null, name: 'Not assigned' }].map((p) => ({
        name: p.name,
        assigned: received.find((r) => r.userId === p.id)?._count ?? 0,
        open: open.find((r) => r.ownerId === p.id)?._count ?? 0,
        untouched: untouched.find((r) => r.ownerId === p.id)?._count ?? 0,
      }));
      return {
        columns: [
          text('name', 'Person'),
          num('assigned', 'Leads assigned in this period'),
          num('open', 'Open leads now'),
          num('untouched', 'Not contacted yet'),
        ],
        rows: rows.filter((r) => r.assigned + r.open > 0).sort((a, b) => b.assigned - a.assigned || b.open - a.open),
      };
    },
    lost: async () => {
      const where = { ...own, archivedAt: null, lostAt: inRange, stage: { category: 'LOST' as const } };
      const [counts, values] = await Promise.all([
        ctx.db.lead.groupBy({ by: ['lostReason'], where, _count: true }),
        ctx.db.lead.groupBy({ by: ['lostReason'], where: { ...where, currency }, _sum: { dealValue: true } }),
      ]);
      const total = counts.reduce((sum, r) => sum + r._count, 0);
      return {
        columns: [
          text('name', 'Reason'),
          num('leads', 'Leads lost'),
          pct('share', 'Share'),
          cash('value', 'Value lost'),
        ],
        rows: counts
          .sort((a, b) => b._count - a._count)
          .map((r) => ({
            name: r.lostReason ?? 'No reason given',
            leads: r._count,
            share: rate(r._count, total),
            value: values.find((v) => v.lostReason === r.lostReason)?._sum.dealValue?.toNumber() ?? 0,
          })),
      };
    },
    conversions: async () => {
      type Row = { key: string | null } & Record<
        'leads' | 'qualified' | 'won' | 'uploaded' | 'succeeded' | 'failed' | 'waiting',
        number
      >;
      // Leads that came from Google Ads in this period, and what has become of them and their conversions.
      const rows = await ctx.db.$queryRaw<Row[]>`
        SELECT l."campaignId"::text AS key,
          count(DISTINCT l.id)::int AS leads,
          count(DISTINCT l.id) FILTER (WHERE l."qualifiedAt" IS NOT NULL)::int AS qualified,
          count(DISTINCT l.id) FILTER (WHERE s.category = 'WON')::int AS won,
          count(c.id) FILTER (WHERE c."submittedAt" IS NOT NULL OR c.status = 'SUCCEEDED')::int AS uploaded,
          count(c.id) FILTER (WHERE c.status = 'SUCCEEDED')::int AS succeeded,
          count(c.id) FILTER (WHERE c.status IN ('FAILED', 'REQUIRES_ATTENTION'))::int AS failed,
          count(c.id) FILTER (WHERE c.status IN ('PENDING', 'PROCESSING', 'SUBMITTED'))::int AS waiting
        FROM "Lead" l JOIN "LeadStage" s ON s.id = l."stageId" LEFT JOIN "ConversionEvent" c ON c."leadId" = l.id
        WHERE l."archivedAt" IS NULL AND l."enquiredAt" >= ${range.from} AND l."enquiredAt" < ${range.to}
          AND (l."adPlatform" = 'google_ads' OR c.id IS NOT NULL) ${owned('l', ownerId)}
        GROUP BY 1 ORDER BY leads DESC, key`;
      const names = await ctx.db.campaign.findMany({ where: { id: { in: rows.flatMap((r) => r.key ?? []) } } });
      return {
        columns: [
          text('name', 'Campaign'),
          num('leads', 'Leads captured'),
          num('qualified', 'Qualified leads'),
          num('won', 'Closed won leads'),
          num('uploaded', 'Uploaded conversions'),
          num('succeeded', 'Processed by Google'),
          num('failed', 'Failed conversions'),
          num('waiting', 'Waiting'),
          pct('successRate', 'Upload success rate'),
        ],
        rows: rows.map(({ key: id, ...r }) => ({
          name: names.find((n) => n.id === id)?.name ?? 'No campaign',
          ...r,
          successRate: r.succeeded + r.failed > 0 ? rate(r.succeeded, r.succeeded + r.failed) : null,
        })),
      };
    },
  };
  return { key, title: REPORTS[key], currency, ...(await build[key]()) };
}
