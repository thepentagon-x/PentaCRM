'use client';
import type { AuditEntry, Paged } from '@pentacrm/contracts';
import { EmptyState, Section, Select } from '@pentacrm/ui';
import { useSearchParams } from 'next/navigation';
import { DataTable } from '@/components/data-table';
import { useApi, useLookups } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { dateTime, titleCase } from '@/lib/format';
import { SettingsHeading } from './layout';

export function AuditPage() {
  const state = useListState('');
  const actorId = useSearchParams().get('actorId') ?? '';
  const { users } = useLookups();
  const { data, error, refetch } = useApi<Paged<AuditEntry>>('/audit', { actorId, page: state.page });
  return (
    <>
      <SettingsHeading
        title="Audit log"
        intro="Who changed what. Entries cannot be edited or removed here."
        action={
          <Select
            aria-label="Person"
            className="w-auto"
            value={actorId}
            onChange={(e) => state.set({ actorId: e.target.value })}
          >
            <option value="">Anyone</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        }
      />
      <Section>
        <DataTable
          label="Audit log"
          rows={data?.data}
          error={error}
          onRetry={() => void refetch()}
          empty={<EmptyState title="No entries" />}
          columns={[
            { key: 'at', label: 'When', cell: (a) => dateTime(a.createdAt) },
            { key: 'actor', label: 'Who', cell: (a) => a.actor?.name ?? 'System' },
            { key: 'action', label: 'Action', cell: (a) => titleCase(a.action.replaceAll('.', ' ')) },
            { key: 'entity', label: 'On', cell: (a) => titleCase(a.entityType) },
            { key: 'changes', label: 'Changed', cell: (a) => Object.keys(a.changes).join(', ') || '–' },
          ]}
          paging={data && { ...data, onPage: state.setPage }}
        />
      </Section>
    </>
  );
}
