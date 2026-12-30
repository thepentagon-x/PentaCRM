'use client';
import type { Dashboard, ReportBucket } from '@pentacrm/contracts';
import { Button, EmptyState, ErrorState, Hint, Section, SkeletonRows, asTone, cn, tones } from '@pentacrm/ui';
import { ArrowDownRight, ArrowUpRight, CalendarClock } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader } from '@/components/page';
import { RangePicker, useRange } from '@/components/range-picker';
import { BriefingCard } from '@/features/ai/briefing';
import { useApi, useCan } from '@/hooks/use-api';
import { date, money, number, percent, relative } from '@/lib/format';

const SERIES = [
  { key: 'leads', label: 'New leads', color: 'var(--color-chart-1)' },
  { key: 'qualified', label: 'Qualified', color: 'var(--color-chart-2)' },
  { key: 'won', label: 'Won', color: 'var(--color-chart-3)' },
] as const;

export function DashboardPage() {
  const { query } = useRange();
  const can = useCan();
  const { data: d, error, refetch } = useApi<Dashboard>(query ? '/dashboard' : null, query ?? undefined);
  return (
    <>
      <PageHeader title="Dashboard">
        <RangePicker />
      </PageHeader>
      {error && !d ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !d ? (
        query ? (
          <SkeletonRows rows={10} />
        ) : (
          <EmptyState title="Choose a start and end date" />
        )
      ) : (
        <div className="grid gap-4 p-4 md:px-6">
          <BriefingCard />
          <p className="text-muted">
            {date(d.range.from)} to {date(d.range.to)}
            {d.otherCurrencies.length > 0 &&
              `. Amounts in ${d.otherCurrencies.join(', ')} are not included in ${d.currency} totals.`}
          </p>
          <Totals d={d} />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Trend trend={d.trend} />
            <Stages stages={d.stages} />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Buckets title="Leads by source" name="Source" rows={d.sources} currency={d.currency} />
            <Buckets title="Campaign quality" name="Campaign" rows={d.campaigns} currency={d.currency} />
            {can('reports.team') && <Buckets title="Sales team" name="Person" rows={d.team} currency={d.currency} />}
            <FollowUps rows={d.followUps} />
          </div>
        </div>
      )}
    </>
  );
}

function Totals({ d }: { d: Dashboard }) {
  const t = d.totals;
  const money0 = (v: number) => money(v, d.currency, true);
  const items: {
    label: string;
    hint: string;
    value: string;
    now?: number;
    before?: number;
    note?: string;
    warn?: boolean;
  }[] = [
    {
      label: 'New leads',
      hint: 'Enquiries that arrived in this period.',
      value: number(t.newLeads),
      now: t.newLeads,
      before: d.previous.newLeads,
    },
    { label: 'Contacted', hint: 'Leads that were first contacted in this period.', value: number(t.contacted) },
    {
      label: 'Qualified',
      hint: 'Leads that first became qualified in this period.',
      value: number(t.qualified),
      now: t.qualified,
      before: d.previous.qualified,
    },
    {
      label: 'Site visits and meetings',
      hint: 'Leads that first reached a visit or meeting in this period.',
      value: number(t.meetings),
    },
    {
      label: 'Won',
      hint: 'Leads won in this period that are still won.',
      value: number(t.won),
      now: t.won,
      before: d.previous.won,
    },
    { label: 'Lost', hint: 'Leads lost in this period that are still lost.', value: number(t.lost) },
    {
      label: 'Won revenue',
      hint: 'Won deals, and won leads without a deal. Nothing is counted twice.',
      value: money0(t.wonRevenue),
      now: t.wonRevenue,
      before: d.previous.wonRevenue,
    },
    {
      label: 'Open pipeline',
      hint: 'The value of all open deals today, whatever the period.',
      value: money0(t.pipelineValue),
      note: `${number(t.openDeals)} open deals`,
    },
    {
      label: 'Leads that qualify',
      hint: 'Of the leads that arrived in this period, the share that has qualified so far.',
      value: percent(t.qualifiedRate),
    },
    {
      label: 'Leads that are won',
      hint: 'Of the leads that arrived in this period, the share that is won so far.',
      value: percent(t.wonRate),
    },
    { label: 'All leads', hint: 'Every lead that is not archived, whatever the period.', value: number(t.totalLeads) },
    {
      label: 'Need a follow-up',
      hint: 'Open leads with a follow-up today or earlier.',
      value: number(t.needFollowUp),
      note: t.overdueFollowUps ? `${number(t.overdueFollowUps)} overdue` : 'None overdue',
      warn: t.overdueFollowUps > 0,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
      {items.map((i) => {
        const change = i.before ? ((i.now ?? 0) - i.before) / i.before : null;
        return (
          <div key={i.label} className="bg-canvas px-4 py-3">
            <dt className="flex items-center justify-between gap-1 text-[13px] text-muted">
              {i.label} <Hint about={i.label}>{i.hint}</Hint>
            </dt>
            <dd className="text-xl font-semibold tabular-nums">{i.value}</dd>
            {change !== null && (
              <dd className="flex items-center gap-0.5 text-xs text-muted">
                {change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
                {change >= 0 ? 'Up' : 'Down'} {percent(Math.abs(change))} on the period before
              </dd>
            )}
            {i.note && <dd className={cn('text-xs', i.warn ? 'font-medium text-danger' : 'text-muted')}>{i.note}</dd>}
          </div>
        );
      })}
    </dl>
  );
}

function Trend({ trend }: { trend: Dashboard['trend'] }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Section
      title="Leads over time"
      hint="How many leads arrived, qualified and were won on each day."
      action={
        <Button variant="ghost" size="sm" onClick={() => setAsTable(!asTable)}>
          {asTable ? 'Show chart' : 'Show table'}
        </Button>
      }
    >
      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b text-[13px] text-muted">
                <th className="px-4 py-2 font-medium">Day</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="px-4 py-2 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trend.map((row) => (
                <tr key={row.date} className="border-b last:border-b-0">
                  <td className="px-4 py-1.5">{date(row.date)}</td>
                  {SERIES.map((s) => (
                    <td key={s.key} className="px-4 py-1.5 text-right tabular-nums">
                      {row[s.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-4">
          <ul className="mb-2 flex flex-wrap gap-4 text-[13px]">
            {SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} /> {s.label}
              </li>
            ))}
          </ul>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: -20 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="var(--color-line)" />
              <XAxis
                dataKey="date"
                tickFormatter={date}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
                tick={{ fill: 'var(--color-muted)', fontSize: 12 }}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--color-muted)', fontSize: 12 }}
              />
              <Tooltip
                cursor={{ stroke: 'var(--color-line-strong)' }}
                labelFormatter={(label) => date(String(label))}
                contentStyle={{
                  borderRadius: 6,
                  borderColor: 'var(--color-line)',
                  background: 'var(--color-raised)',
                  fontSize: 13,
                }}
                itemStyle={{ color: 'var(--color-ink)' }}
              />
              {SERIES.map((s) => (
                <Line
                  key={s.key}
                  name={s.label}
                  dataKey={s.key}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={trend.length < 3}
                  activeDot={{ r: 4, stroke: 'var(--color-canvas)', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </Section>
  );
}

function Stages({ stages }: { stages: Dashboard['stages'] }) {
  const max = Math.max(1, ...stages.map((s) => s.count));
  return (
    <Section title="Leads by stage" hint="Where all your leads are now. Click a stage to see them.">
      <ul className="grid gap-3 p-4">
        {stages.map((s) => (
          <li key={s.id}>
            <Link
              href={`/leads?filter=${encodeURIComponent(JSON.stringify({ match: 'all', conditions: [{ field: 'stageId', operator: 'equals', value: s.id }] }))}`}
              className="group block"
            >
              <span className="flex justify-between">
                <span className="group-hover:underline">{s.name}</span>
                <span className="font-medium tabular-nums">{number(s.count)}</span>
              </span>
              <span className="mt-1 block h-2">
                <span
                  className={cn('block h-full rounded-r-sm', tones[asTone(s.color)].solid)}
                  style={{ width: `${(s.count / max) * 100}%` }}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Buckets({
  title,
  name,
  rows,
  currency,
}: {
  title: string;
  name: string;
  rows: ReportBucket[];
  currency: string;
}) {
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-muted">No leads in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b text-[13px] text-muted">
                {[name, 'Leads', 'Qualified', 'Won', 'Revenue'].map((h, i) => (
                  <th key={h} className={cn('px-4 py-2 font-medium', i > 0 && 'text-right')}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r) => (
                <tr key={r.key} className="border-b last:border-b-0">
                  <td className="px-4 py-2">{r.label}</td>
                  <td className="px-4 py-2 text-right">{number(r.leads)}</td>
                  <td className="px-4 py-2 text-right">{number(r.qualified)}</td>
                  <td className="px-4 py-2 text-right">{number(r.won)}</td>
                  <td className="px-4 py-2 text-right">{money(r.revenue, currency, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function FollowUps({ rows }: { rows: Dashboard['followUps'] }) {
  return (
    <Section title="Follow up next" hint="Open leads with a planned follow-up, the most urgent first.">
      {rows.length === 0 ? (
        <EmptyState icon={<CalendarClock />} title="No follow-ups planned" />
      ) : (
        <ul>
          {rows.map((f) => (
            <li key={f.id} className="border-b last:border-b-0">
              <Link
                href={`/leads/${f.id}`}
                className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-shell"
              >
                <span className="min-w-0 truncate">
                  {f.name} <span className="text-muted">{f.owner ?? 'Nobody assigned'}</span>
                </span>
                <span className={cn('shrink-0', f.isOverdue ? 'font-medium text-danger' : 'text-muted')}>
                  {f.isOverdue ? `Overdue, ${relative(f.followUpAt)}` : relative(f.followUpAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
