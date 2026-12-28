/** Dashboard and reports, counted like packages/application/src/insights.ts does it in SQL. */
import {
  REPORTS,
  type Dashboard,
  type Report,
  type ReportBucket,
  type ReportKey,
  type rangeQuery,
} from '@pentacrm/contracts';
import { addDays, dayIn, resolveRange, startOfDay, type DateRange } from '@pentacrm/domain/time';
import type { z } from 'zod';
import { activeStages, find } from './records';
import type { Db } from './store';

type RangeInput = z.output<typeof rangeQuery>;
type By = 'ownerId' | 'sourceId' | 'campaignId';
const KINDS = [
  'lead',
  'lead_qualified',
  'lead_won',
  'contacted',
  'qualified',
  'meeting',
  'won',
  'lost',
  'revenue',
] as const;
type Kind = (typeof KINDS)[number];
type Counts = Record<Kind, number>;
type Fact = Record<By, string | null> & { kind: Kind; at: string; amount: number };

const none = () => Object.fromEntries(KINDS.map((k) => [k, 0])) as Counts;
const rate = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const within = (range: DateRange, at: string | null) =>
  !!at && Date.parse(at) >= range.from.getTime() && Date.parse(at) < range.to.getTime();
const leadsOf = (db: Db, ownerId?: string) =>
  db.leads
    .filter((l) => !l.archivedAt && (!ownerId || l.ownerId === ownerId))
    .map((l) => ({ ...l, category: find(db.leadStages, l.stageId, 'Stage').category }));
const dealsOf = (db: Db, ownerId?: string) =>
  db.deals
    .filter((d) => !d.archivedAt && (!ownerId || d.ownerId === ownerId))
    .map((d) => ({ ...d, category: find(db.dealStages, d.stageId, 'Stage').category }));
const isOpen = (r: { category: string }) => r.category !== 'WON' && r.category !== 'LOST';

/** One row for each thing that happened in the period. A won lead with deals brings in its deals' revenue, not its own. */
function facts(db: Db, range: DateRange, ownerId: string | undefined, currency: string): Fact[] {
  const rows: Fact[] = [];
  const add = (from: Record<By, string | null>, kind: Kind, at: string | null, amount = 0) => {
    const { ownerId: owner, sourceId, campaignId } = from;
    if (at && within(range, at)) rows.push({ ownerId: owner, sourceId, campaignId, kind, at, amount });
  };
  for (const l of leadsOf(db, ownerId)) {
    add(l, 'lead', l.enquiredAt);
    if (l.qualifiedAt) add(l, 'lead_qualified', l.enquiredAt);
    if (l.category === 'WON') add(l, 'lead_won', l.enquiredAt);
    add(l, 'contacted', l.contactedAt);
    add(l, 'qualified', l.qualifiedAt);
    add(l, 'meeting', l.meetingAt);
    if (l.category === 'WON') add(l, 'won', l.wonAt);
    if (l.category === 'LOST') add(l, 'lost', l.lostAt);
    const hasDeal = db.deals.some((d) => d.leadId === l.id && !d.archivedAt);
    if (l.category === 'WON' && l.currency === currency && l.dealValue !== null && !hasDeal)
      add(l, 'revenue', l.wonAt, l.dealValue);
  }
  for (const d of dealsOf(db, ownerId)) {
    if (d.category !== 'WON' || d.currency !== currency || d.value === null) continue;
    const lead = db.leads.find((l) => l.id === d.leadId);
    const from = { ownerId: d.ownerId, sourceId: lead?.sourceId ?? null, campaignId: lead?.campaignId ?? null };
    add(from, 'revenue', d.closedAt, d.value);
  }
  return rows;
}
function count(rows: Fact[], key: (f: Fact) => string | null): Map<string | null, Counts> {
  const result = new Map<string | null, Counts>();
  for (const f of rows) {
    const counts = result.get(key(f)) ?? none();
    counts[f.kind] += f.kind === 'revenue' ? f.amount : 1;
    result.set(key(f), counts);
  }
  return result;
}

/** Groups with their names, largest first. */
function named(db: Db, rows: Fact[], by: By) {
  const [names, blank] = {
    ownerId: [db.users, 'Not assigned'] as const,
    sourceId: [db.sources, 'No source'] as const,
    campaignId: [db.campaigns, 'No campaign'] as const,
  }[by];
  return [...count(rows, (f) => f[by])]
    .map(([key, counts]) => ({ key: key ?? 'none', label: names.find((n) => n.id === key)?.name ?? blank, counts }))
    .sort(
      (a, b) => b.counts.lead - a.counts.lead || b.counts.revenue - a.counts.revenue || a.label.localeCompare(b.label),
    );
}
const buckets = (rows: ReturnType<typeof named>, limit = 8): ReportBucket[] =>
  rows.slice(0, limit).map(({ key, label, counts: n }) => ({
    key,
    label,
    leads: n.lead,
    qualified: n.qualified,
    won: n.won,
    revenue: n.revenue,
  }));

export function dashboard(db: Db, input: RangeInput): Dashboard {
  const { defaultCurrency: currency, timezone } = db.settings;
  const { ownerId } = input;
  const now = new Date();
  const range = resolveRange(input, now, timezone);
  const current = facts(db, range, ownerId, currency);
  const t = count(current, () => null).get(null) ?? none();
  const p = count(facts(db, range.previous, ownerId, currency), () => null).get(null) ?? none();
  const days = count(current, (f) => dayIn(new Date(f.at), timezone));
  const leads = leadsOf(db, ownerId);
  const openDeals = dealsOf(db, ownerId).filter(isOpen);
  const followUps = leads
    .flatMap((l) => (isOpen(l) && l.followUpAt ? [{ ...l, followUpAt: l.followUpAt }] : []))
    .sort((a, b) => a.followUpAt.localeCompare(b.followUpAt));
  const before = (at: Date) => followUps.filter((l) => Date.parse(l.followUpAt) < at.getTime()).length;
  const trend: Dashboard['trend'] = [];
  const last = dayIn(new Date(range.to.getTime() - 1), timezone);
  for (let day = dayIn(range.from, timezone); day <= last && trend.length < 732; day = addDays(day, 1)) {
    const d = days.get(day);
    trend.push({ date: day, leads: d?.lead ?? 0, qualified: d?.qualified ?? 0, won: d?.won ?? 0 });
  }
  const currencies = [
    ...leads.flatMap((l) => (l.dealValue === null ? [] : l.currency)),
    ...dealsOf(db, ownerId).flatMap((d) => (d.value === null ? [] : d.currency)),
  ];
  return {
    range: { from: range.from.toISOString(), to: new Date(range.to.getTime() - 1).toISOString() },
    currency,
    totals: {
      totalLeads: leads.length,
      newLeads: t.lead,
      contacted: t.contacted,
      qualified: t.qualified,
      meetings: t.meeting,
      won: t.won,
      lost: t.lost,
      openDeals: openDeals.length,
      pipelineValue: openDeals.reduce((sum, d) => sum + (d.currency === currency ? (d.value ?? 0) : 0), 0),
      wonRevenue: t.revenue,
      qualifiedRate: rate(t.lead_qualified, t.lead),
      wonRate: rate(t.lead_won, t.lead),
      needFollowUp: before(startOfDay(addDays(dayIn(now, timezone), 1), timezone)),
      overdueFollowUps: before(now),
    },
    previous: { newLeads: p.lead, qualified: p.qualified, won: p.won, wonRevenue: p.revenue },
    otherCurrencies: [...new Set(currencies)].filter((x) => x !== currency).sort(),
    trend,
    stages: activeStages(db.leadStages).map(({ id, name, color }) => ({
      id,
      name,
      color,
      count: leads.filter((l) => l.stageId === id).length,
    })),
    sources: buckets(named(db, current, 'sourceId')),
    campaigns: buckets(named(db, current, 'campaignId')),
    team: buckets(named(db, current, 'ownerId'), 20),
    followUps: followUps.slice(0, 8).map((l) => ({
      id: l.id,
      name: l.fullName,
      owner: db.users.find((u) => u.id === l.ownerId)?.name ?? null,
      followUpAt: l.followUpAt,
      isOverdue: Date.parse(l.followUpAt) < now.getTime(),
    })),
  };
}

type Table = Pick<Report, 'columns' | 'rows'>;
const columns = (type: Report['columns'][number]['type']) => (key: string, label: string) => ({ key, label, type });
const [text, num, pct, cash] = [columns('text'), columns('number'), columns('percent'), columns('money')];
const sum = <T>(rows: T[], value: (row: T) => number | null) => rows.reduce((n, r) => n + (value(r) ?? 0), 0);

export function report(db: Db, key: ReportKey, input: RangeInput): Report {
  const { defaultCurrency: currency, timezone } = db.settings;
  const { ownerId } = input;
  const range = resolveRange(input, new Date(), timezone);
  const all = facts(db, range, ownerId, currency);
  const leads = leadsOf(db, ownerId);
  const value = (rows: typeof leads) => sum(rows, (l) => (l.currency === currency ? l.dealValue : 0));

  const quality = (by: By, label: string): Table => ({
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
    rows: named(db, all, by).map(({ label: name, counts: n }) => ({
      name,
      leads: n.lead,
      qualified: n.qualified,
      qualifiedRate: rate(n.lead_qualified, n.lead),
      won: n.won,
      lost: n.lost,
      wonRate: rate(n.lead_won, n.lead),
      revenue: n.revenue,
    })),
  });

  const build: Record<ReportKey, () => Table> = {
    sources: () => quality('sourceId', 'Source'),
    campaigns: () => quality('campaignId', 'Campaign'),
    stages: () => {
      const arrived = leads.filter((l) => within(range, l.enquiredAt));
      return {
        columns: [
          text('name', 'Current stage'),
          num('leads', 'Leads'),
          pct('share', 'Share'),
          cash('value', 'Deal value'),
        ],
        rows: [...db.leadStages]
          .sort((a, b) => a.position - b.position)
          .flatMap((s) => {
            const mine = arrived.filter((l) => l.stageId === s.id);
            if (!s.isActive && mine.length === 0) return [];
            return [{ name: s.name, leads: mine.length, share: rate(mine.length, arrived.length), value: value(mine) }];
          }),
      };
    },
    team: () => ({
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
      rows: named(db, all, 'ownerId').map(({ key: id, label: name, counts: n }) => ({
        name,
        leads: n.lead,
        contacted: n.contacted,
        qualified: n.qualified,
        won: n.won,
        lost: n.lost,
        wonRate: rate(n.lead_won, n.lead),
        revenue: n.revenue,
        tasks: db.tasks.filter((x) => x.assigneeId === id && x.status === 'DONE' && within(range, x.completedAt))
          .length,
        calls: db.calls.filter((x) => x.userId === id && within(range, x.startedAt)).length,
      })),
    }),
    assignments: () => ({
      columns: [
        text('name', 'Person'),
        num('assigned', 'Leads assigned in this period'),
        num('open', 'Open leads now'),
        num('untouched', 'Not contacted yet'),
      ],
      rows: [...db.users]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ id, name }): { id: string | null; name: string } => ({ id, name }))
        .concat({ id: null, name: 'Not assigned' })
        .map(({ id, name }) => {
          const open = leads.filter((l) => l.ownerId === id && isOpen(l));
          return {
            name,
            assigned: db.assignments.filter(
              (a) => a.userId === id && within(range, a.assignedAt) && leads.some((l) => l.id === a.leadId),
            ).length,
            open: open.length,
            untouched: open.filter((l) => !l.contactedAt && !l.qualifiedAt).length,
          };
        })
        .filter((r) => r.assigned + r.open > 0)
        .sort((a, b) => b.assigned - a.assigned || b.open - a.open),
    }),
    lost: () => {
      const lost = leads.filter((l) => l.category === 'LOST' && within(range, l.lostAt));
      return {
        columns: [
          text('name', 'Reason'),
          num('leads', 'Leads lost'),
          pct('share', 'Share'),
          cash('value', 'Value lost'),
        ],
        rows: [...new Set(lost.map((l) => l.lostReason))]
          .map((reason) => {
            const mine = lost.filter((l) => l.lostReason === reason);
            const name = reason ?? 'No reason given';
            return { name, leads: mine.length, share: rate(mine.length, lost.length), value: value(mine) };
          })
          .sort((a, b) => b.leads - a.leads),
      };
    },
    conversions: () => {
      const uploads = (id: string) => db.conversions.filter((v) => v.leadId === id);
      const ads = leads.filter(
        (l) => within(range, l.enquiredAt) && (l.adPlatform === 'google_ads' || uploads(l.id).length > 0),
      );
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
        rows: [...new Set(ads.map((l) => l.campaignId))]
          .map((id) => {
            const mine = ads.filter((l) => l.campaignId === id);
            const sent = mine.flatMap((l) => uploads(l.id));
            const succeeded = sent.filter((v) => v.status === 'SUCCEEDED').length;
            const failed = sent.filter((v) => v.status === 'FAILED' || v.status === 'REQUIRES_ATTENTION').length;
            return {
              name: db.campaigns.find((x) => x.id === id)?.name ?? 'No campaign',
              leads: mine.length,
              qualified: mine.filter((l) => l.qualifiedAt).length,
              won: mine.filter((l) => l.category === 'WON').length,
              uploaded: succeeded,
              succeeded,
              failed,
              waiting: sent.length - succeeded - failed,
              successRate: succeeded + failed > 0 ? rate(succeeded, succeeded + failed) : null,
            };
          })
          .sort((a, b) => b.leads - a.leads),
      };
    },
  };
  return { key, title: REPORTS[key], currency, ...build[key]() };
}
