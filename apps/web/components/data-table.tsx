'use client';
import { Button, Checkbox, EmptyState, ErrorState, SkeletonRows, cn } from '@pentacrm/ui';
import { tableFeatures, useTable, type ColumnDef } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useMemo, type ReactNode } from 'react';
import { number } from '@/lib/format';

const features = tableFeatures({});
const NO_ROWS: never[] = [];

export interface Column<T> {
  key: string;
  label: string;
  /** API sort field, when the column can be sorted. */
  sort?: string;
  align?: 'right';
  /** Hidden until chosen in the column menu. */
  optional?: boolean;
  cell: (row: T) => ReactNode;
}

interface Props<T extends { id: string }> {
  /** Names the table for screen readers. */
  label: string;
  rows: T[] | undefined;
  columns: Column<T>[];
  error?: Error | null;
  onRetry?: () => void;
  href?: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowName?: (row: T) => string;
  sort?: string;
  onSort?: (sort: string) => void;
  selected?: ReadonlySet<string>;
  onSelect?: (ids: Set<string>) => void;
  groupBy?: (row: T) => string;
  empty: ReactNode;
  paging?: { page: number; pageSize: number; total: number; onPage: (page: number) => void };
}

/** Every list in the product. Sorting, filtering and paging happen on the server. */
export function DataTable<T extends { id: string }>(props: Props<T>) {
  const { rows, columns, selected, onSelect, sort, onSort, paging, groupBy } = props;
  const defs = useMemo<ColumnDef<typeof features, T>[]>(
    () => columns.map((c) => ({ id: c.key, header: c.label, cell: ({ row }) => c.cell(row.original) })),
    [columns],
  );
  const table = useTable({ features, columns: defs, data: rows ?? (NO_ROWS as T[]), getRowId: (row) => row.id });

  if (props.error && !rows) return <ErrorState message={props.error.message} onRetry={props.onRetry} />;
  if (!rows) return <SkeletonRows rows={8} />;
  if (rows.length === 0) return <>{props.empty}</>;

  const byKey = new Map(columns.map((c) => [c.key, c]));
  const allSelected = rows.every((r) => selected?.has(r.id));
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onSelect?.(next);
  };
  const items = table.getRowModel().rows;
  const groups = groupBy
    ? [...Map.groupBy(items, (r) => groupBy(r.original))].sort(([a], [b]) => a.localeCompare(b))
    : [['', items] as const];

  return (
    <>
      <div className="overflow-x-auto">
        <table aria-label={props.label} className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b">
              {onSelect && (
                <th className="w-10 pl-4">
                  <Checkbox
                    aria-label="Select all rows on this page"
                    checked={allSelected ? true : rows.some((r) => selected?.has(r.id)) ? 'indeterminate' : false}
                    onCheckedChange={(on) =>
                      toggle(
                        rows.map((r) => r.id),
                        on === true,
                      )
                    }
                  />
                </th>
              )}
              {columns.map((c) => {
                const active = c.sort && sort?.replace(/^-/, '') === c.sort;
                const descending = sort?.startsWith('-');
                return (
                  <th
                    key={c.key}
                    aria-sort={active ? (descending ? 'descending' : 'ascending') : undefined}
                    className={cn(
                      'h-9 px-3 text-[13px] font-medium whitespace-nowrap text-muted first:pl-4',
                      c.align === 'right' && 'text-right',
                    )}
                  >
                    {c.sort && onSort ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-ink"
                        onClick={() => onSort(active && !descending ? `-${c.sort}` : (c.sort as string))}
                      >
                        {c.label}
                        {active && (descending ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />)}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {groups.map(([group, members]) => (
              <Fragment key={group}>
                {groupBy && (
                  <tr className="border-b bg-shell">
                    <th colSpan={columns.length + (onSelect ? 1 : 0)} className="px-4 py-1.5 font-medium">
                      {group} <span className="font-normal text-muted">{members.length}</span>
                    </th>
                  </tr>
                )}
                {members.map((row) => {
                  const name = props.rowName?.(row.original) ?? 'row';
                  return (
                    <tr
                      key={row.id}
                      className={cn(
                        'border-b hover:bg-shell',
                        selected?.has(row.id) && 'bg-select-soft hover:bg-select-soft',
                      )}
                    >
                      {onSelect && (
                        <td className="w-10 pl-4">
                          <Checkbox
                            aria-label={`Select ${name}`}
                            checked={selected?.has(row.id) ?? false}
                            onCheckedChange={(on) => toggle([row.id], on === true)}
                          />
                        </td>
                      )}
                      {row.getAllCells().map((cell, i) => (
                        <td
                          key={cell.id}
                          className={cn(
                            'h-11 max-w-72 truncate px-3 first:pl-4',
                            byKey.get(cell.column.id)?.align === 'right' && 'text-right',
                          )}
                        >
                          {i === 0 && props.href ? (
                            <Link href={props.href(row.original)} className="font-medium hover:underline">
                              <table.FlexRender cell={cell} />
                            </Link>
                          ) : i === 0 && props.onRowClick ? (
                            <button
                              type="button"
                              className="max-w-full truncate font-medium hover:underline"
                              onClick={() => props.onRowClick?.(row.original)}
                            >
                              <table.FlexRender cell={cell} />
                            </button>
                          ) : (
                            <table.FlexRender cell={cell} />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {paging && <Pager {...paging} />}
    </>
  );
}

function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Pages" className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-muted">
      <span aria-live="polite">
        {number(Math.min(total, (page - 1) * pageSize + 1))} to {number(Math.min(total, page * pageSize))} of{' '}
        {number(total)}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="ml-auto"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span>
        Page {page} of {last}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next page"
        disabled={page >= last}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight />
      </Button>
    </nav>
  );
}
export const NoMatches = ({ onClear }: { onClear: () => void }) => (
  <EmptyState title="Nothing matches these filters" action={<Button onClick={onClear}>Clear filters</Button>}>
    Try a different search, or remove a filter.
  </EmptyState>
);
