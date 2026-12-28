'use client';
import { REPORTS, type Report, type ReportKey } from '@pentacrm/contracts';
import { Button, EmptyState, ErrorState, SkeletonRows, cn } from '@pentacrm/ui';
import { Download } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/page';
import { RangePicker, useRange } from '@/components/range-picker';
import { useApi, useCan } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { toQueryString } from '@/lib/api';
import { money, number, percent } from '@/lib/format';

const NEEDS = { team: 'reports.team', assignments: 'reports.team', conversions: 'conversions.view' } as const;

export function ReportsPage() {
  const can = useCan();
  const { set } = useListState('');
  const { query } = useRange();
  const keys = (Object.keys(REPORTS) as ReportKey[]).filter(
    (k) => !(k in NEEDS) || can(NEEDS[k as keyof typeof NEEDS]),
  );
  const wanted = useSearchParams().get('report') as ReportKey | null;
  const key = wanted && keys.includes(wanted) ? wanted : 'sources';
  const { data: r, error, refetch } = useApi<Report>(query ? `/reports/${key}` : null, query ?? undefined);
  const show = (value: string | number | null | undefined, type: Report['columns'][number]['type']) => {
    if (value === null || value === undefined) return '–';
    if (typeof value === 'string') return value;
    return type === 'money' ? money(value, r?.currency ?? 'USD') : type === 'percent' ? percent(value) : number(value);
  };
  const firstNumber = r?.columns.find((c) => c.type === 'number');
  const max = Math.max(1, ...(r?.rows.map((row) => Number(firstNumber ? row[firstNumber.key] : 0)) ?? []));
  return (
    <>
      <PageHeader title="Reports">
        <RangePicker />
        {can('records.export') && query && (
          <Button asChild>
            <a href={`/api/v1/reports/${key}/export${toQueryString(query)}`} download>
              <Download /> Export CSV
            </a>
          </Button>
        )}
      </PageHeader>
      <div className="grid flex-1 content-start md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav
          aria-label="Reports"
          className="flex gap-1 overflow-x-auto border-b p-3 md:flex-col md:border-r md:border-b-0"
        >
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              aria-current={k === key ? 'page' : undefined}
              onClick={() => set({ report: k })}
              className={cn(
                'shrink-0 rounded-md px-2.5 py-1.5 text-left hover:bg-hover',
                k === key && 'bg-accent-soft font-medium text-accent-strong',
              )}
            >
              {REPORTS[k]}
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          {error && !r ? (
            <ErrorState message={error.message} onRetry={() => void refetch()} />
          ) : !r ? (
            query ? (
              <SkeletonRows />
            ) : (
              <EmptyState title="Choose a start and end date" />
            )
          ) : r.rows.length === 0 ? (
            <EmptyState title="Nothing to report for this period">Choose a longer period to see more.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table aria-label={r.title} className="w-full text-left">
                <thead>
                  <tr className="border-b text-[13px] text-muted">
                    {r.columns.map((c) => (
                      <th
                        key={c.key}
                        className={cn('px-4 py-2 font-medium whitespace-nowrap', c.type !== 'text' && 'text-right')}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((row, i) => (
                    <tr key={i} className="border-b">
                      {r.columns.map((c, n) => (
                        <td key={c.key} className={cn('px-4 py-2', c.type !== 'text' && 'text-right tabular-nums')}>
                          {show(row[c.key], c.type)}
                          {n === 0 && firstNumber && (
                            <span
                              aria-hidden
                              className="mt-1 block h-1.5 rounded-r-sm bg-chart-1"
                              style={{ width: `${(Number(row[firstNumber.key]) / max) * 100}%` }}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
