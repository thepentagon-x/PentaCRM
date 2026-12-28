'use client';
import type { RangePreset, RangeQuery } from '@pentacrm/contracts';
import { Input, Select } from '@pentacrm/ui';
import { useSearchParams } from 'next/navigation';
import { useCan, useLookups } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';

const PRESETS: Record<RangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This week',
  this_month: 'This month',
  previous_month: 'Previous month',
  this_quarter: 'This quarter',
  custom: 'Custom dates',
};

/** The chosen period, kept in the URL. `query` is null while custom dates are incomplete. */
export function useRange() {
  const params = useSearchParams();
  const range = (params.get('range') ?? 'this_month') as RangePreset;
  const from = params.get('from') ?? undefined;
  const to = params.get('to') ?? undefined;
  const ownerId = params.get('ownerId') ?? undefined;
  const ready = range !== 'custom' || (!!from && !!to && from <= to);
  const query: RangeQuery | null = ready ? { range, ownerId, ...(range === 'custom' ? { from, to } : {}) } : null;
  return { range, from, to, ownerId, query };
}

export function RangePicker() {
  const { set } = useListState('');
  const can = useCan();
  const { users } = useLookups();
  const { range, from, to, ownerId } = useRange();
  return (
    <>
      {can('records.read_all') && (
        <Select
          aria-label="Salesperson"
          className="w-auto"
          value={ownerId ?? ''}
          onChange={(e) => set({ ownerId: e.target.value })}
        >
          <option value="">Whole team</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      )}
      <Select aria-label="Period" className="w-auto" value={range} onChange={(e) => set({ range: e.target.value })}>
        {Object.entries(PRESETS).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </Select>
      {range === 'custom' && (
        <>
          <Input
            type="date"
            aria-label="From"
            className="w-auto"
            max={to}
            value={from ?? ''}
            onChange={(e) => set({ from: e.target.value })}
          />
          <Input
            type="date"
            aria-label="To"
            className="w-auto"
            min={from}
            value={to ?? ''}
            onChange={(e) => set({ to: e.target.value })}
          />
        </>
      )}
    </>
  );
}
