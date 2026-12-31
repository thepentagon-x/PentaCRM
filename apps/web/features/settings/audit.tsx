'use client';
import type { AuditEntry, Paged } from '@pentacrm/contracts';
import { Badge, EmptyState, Section, Select } from '@pentacrm/ui';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { useApi, useLookups } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { date, dateTime, number, titleCase } from '@/lib/format';
import { SettingsHeading } from './layout';

const KINDS = {
  auth: 'Logins and passwords',
  error: 'Errors',
  lead: 'Leads',
  deal: 'Deals',
  contact: 'Contacts',
  organization: 'Organizations',
  task: 'Tasks',
  note: 'Notes',
  comment: 'Comments',
  call: 'Calls',
  attachment: 'Files',
  email: 'Emails',
  message: 'Messages',
  form: 'Forms',
  import: 'Imports',
  automation: 'Automations',
  connector: 'Integrations',
  user: 'Users',
  role: 'Roles',
  settings: 'General settings',
};

const text = (value: unknown) => (typeof value === 'string' ? value : null);

/** What an entry says about the change, in one line. */
function details({ entityType, changes }: AuditEntry, nameOf: (id: string) => string): string {
  if (entityType === 'error')
    return [changes.message, changes.connector ?? changes.automation, changes.where, changes.name, changes.code]
      .flatMap((v) => text(v) || [])
      .join(' · ');
  const [from, to] = [text(changes.from), text(changes.to)];
  if (from || to) return `${from ? nameOf(from) : 'Nobody'} → ${to ? nameOf(to) : 'Nobody'}`;
  if (Array.isArray(changes.fields)) {
    const values = fieldValues.catch({}).parse(changes.values);
    const lines = changes.fields.map(String).map((key) => {
      const change = values[key];
      const show = (value: string | number | null) => shown(key, value, nameOf);
      return change ? `${fieldName(key)}: ${show(change.from)} → ${show(change.to)}` : fieldName(key);
    });
    return lines.join('\n') || '–';
  }
  if (text(changes.via)) return `By ${text(changes.via)}`;
  return text(changes.name) ?? (Object.keys(changes).map(fieldName).join(', ') || '–');
}
const value = z.union([z.string(), z.number(), z.null()]);
const fieldValues = z.record(z.string(), z.object({ from: value, to: value }));

/** "dealValue" becomes "Deal value", and "sourceId" becomes "Source". */
const fieldName = (key: string) => titleCase(key.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'));
function shown(key: string, given: string | number | null, nameOf: (id: string) => string): string {
  if (given === null) return 'empty';
  if (typeof given === 'number') return number(given);
  if (key.endsWith('Id')) return nameOf(given);
  if (key.endsWith('At')) return dateTime(given);
  if (key === 'expectedCloseDate') return date(given);
  return key === 'currency' ? given : titleCase(given);
}

export function AuditPage() {
  const state = useListState('');
  const actorId = useSearchParams().get('actorId') ?? '';
  const entityType = useSearchParams().get('entityType') ?? '';
  const { users, sources, campaigns } = useLookups();
  const nameOf = (id: string) =>
    [...users, ...sources, ...campaigns].find((x) => x.id === id)?.name ??
    (/^[0-9a-f-]{36}$/.test(id) ? 'Unknown' : id);
  const { data, error, refetch } = useApi<Paged<AuditEntry>>('/audit', { actorId, entityType, page: state.page });
  return (
    <>
      <SettingsHeading
        title="Audit log"
        intro="Logins, changes and errors. Entries cannot be edited, and are removed by themselves after three months."
        action={
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label="Kind"
              className="w-auto"
              value={entityType}
              onChange={(e) => state.set({ entityType: e.target.value })}
            >
              <option value="">Everything</option>
              {Object.entries(KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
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
          </div>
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
            {
              key: 'actor',
              label: 'Who',
              cell: (a) => a.actor?.name ?? (a.entityType === 'auth' ? 'Not signed in' : 'System'),
            },
            {
              key: 'action',
              label: 'Action',
              cell: (a) => (
                <span className="inline-flex items-center gap-2">
                  {a.entityType === 'error' && <Badge tone="red">Error</Badge>}
                  {titleCase(a.action.replace(/^(error|auth)\./, '').replaceAll('.', ' '))}
                </span>
              ),
            },
            {
              key: 'entity',
              label: 'On',
              // Whose account a failed login was for.
              cell: (a) =>
                a.entityType === 'auth'
                  ? a.entityId
                    ? nameOf(a.entityId)
                    : 'Unknown account'
                  : titleCase(a.entityType),
            },
            {
              key: 'changes',
              label: 'Details',
              cell: (a) => <span className="block min-w-60 break-words whitespace-pre-line">{details(a, nameOf)}</span>,
            },
          ]}
          paging={data && { ...data, onPage: state.setPage }}
        />
      </Section>
    </>
  );
}
