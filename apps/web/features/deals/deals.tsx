'use client';
import { DEAL_FIELDS, type Deal, type DealBoard, type DealListItem, type Paged } from '@pentacrm/contracts';
import {
  Badge,
  Button,
  Confirm,
  Drawer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Section,
  Segmented,
  Select,
  SkeletonRows,
  StageBadge,
  StageRail,
  Textarea,
} from '@pentacrm/ui';
import {
  Archive,
  ArchiveRestore,
  Download,
  Handshake,
  Kanban,
  LayoutList,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Board, type BoardMove } from '@/components/board';
import { DataTable, NoMatches, type Column } from '@/components/data-table';
import { Details, RecordLayout } from '@/components/details';
import { FilterButton } from '@/components/filter-builder';
import { PageHeader } from '@/components/page';
import { ColumnsButton, SearchBox, ViewsButton } from '@/components/view-tools';
import { CustomFieldInputs, showCustomValue, useCustomFields, type CustomValues } from '@/features/crm/custom-fields';
import { ContactPicker, OrganizationPicker } from '@/features/crm/pickers';
import { Person } from '@/features/leads/columns';
import { LostReasonDialog } from '@/features/leads/leads-page';
import { RecordAi } from '@/features/ai/record-ai';
import { RecordTabs } from '@/features/records/tabs';
import { useAction, useApi, useCan, useLookups, useMe } from '@/hooks/use-api';
import { useListState, useNew } from '@/hooks/use-list-state';
import { api, toQueryString } from '@/lib/api';
import { date, dateTime, money, relative } from '@/lib/format';

export function DealsPage() {
  const state = useListState('-createdAt');
  const can = useCan();
  const { data: me } = useMe();
  const { dealStages } = useLookups();
  const [creating, setCreating] = useNew();
  const [lost, setLost] = useState<BoardMove | null>(null);
  const isBoard = state.layout === 'kanban';
  const { page: _page, sort: _sort, ...boardQuery } = state.query;
  const list = useApi<Paged<DealListItem>>(isBoard ? null : '/deals', state.query);
  const board = useApi<DealBoard>(isBoard ? '/deals/board' : null, boardQuery);
  const move = useAction(({ id, ...body }: BoardMove & { lostReason?: string }) =>
    api(`/deals/${id}/stage`, { method: 'POST', body }),
  );
  const columns = useMemo<Column<DealListItem>[]>(
    () => [
      { key: 'name', label: 'Name', sort: 'name', cell: (d) => d.name },
      { key: 'organization', label: 'Organization', cell: (d) => d.organization?.name ?? '–' },
      {
        key: 'stage',
        label: 'Stage',
        cell: (d) => (
          <span className="inline-flex items-center gap-2.5">
            <StageRail stages={dealStages} current={d.stage} className="hidden lg:inline-flex" />
            <StageBadge stage={d.stage} />
          </span>
        ),
      },
      { key: 'value', label: 'Value', sort: 'value', align: 'right', cell: (d) => money(d.value, d.currency) },
      {
        key: 'probability',
        label: 'Probability',
        sort: 'probability',
        align: 'right',
        cell: (d) => `${d.probability}%`,
      },
      { key: 'owner', label: 'Owner', cell: (d) => <Person name={d.owner?.name} /> },
      {
        key: 'expectedCloseDate',
        label: 'Expected close',
        sort: 'expectedCloseDate',
        cell: (d) => date(d.expectedCloseDate),
      },
      { key: 'createdAt', label: 'Created', sort: 'createdAt', cell: (d) => relative(d.createdAt) },
      { key: 'number', label: 'ID', optional: true, cell: (d) => `D-${String(d.number).padStart(4, '0')}` },
      { key: 'contact', label: 'Contact', optional: true, cell: (d) => d.contact?.name ?? '–' },
    ],
    [dealStages],
  );
  const visible = state.columns ?? columns.filter((c) => !c.optional).map((c) => c.key);

  return (
    <>
      <PageHeader title={state.archived ? 'Archived deals' : 'Deals'}>
        <Segmented
          label="Layout"
          value={isBoard ? 'kanban' : 'list'}
          onChange={(v) => state.set({ layout: v === 'list' ? null : v })}
          options={[
            { value: 'list', label: 'List', icon: <LayoutList /> },
            { value: 'kanban', label: 'Board', icon: <Kanban /> },
          ]}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" aria-label="More deal actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {can('records.export') &&
              (['csv', 'xlsx'] as const).map((format) => (
                <DropdownMenuItem key={format} asChild>
                  <a
                    href={`/api/v1/deals/export${toQueryString({ format, search: state.search, filter: state.query.filter, archived: state.query.archived })}`}
                    download
                  >
                    <Download /> Export as {format === 'csv' ? 'CSV' : 'Excel'}
                  </a>
                </DropdownMenuItem>
              ))}
            <DropdownMenuItem onSelect={() => state.set({ archived: state.archived ? null : 'true', layout: null })}>
              <Archive /> {state.archived ? 'Show active deals' : 'Show archived deals'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {can('records.write') && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus /> New deal
          </Button>
        )}
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
        <SearchBox label="Search deals" value={state.search} onChange={(search) => state.set({ search })} />
        <ViewsButton recordType="DEAL" state={state} />
        <div className="ml-auto flex gap-2">
          <FilterButton value={state.filter} fields={DEAL_FIELDS} onChange={state.setFilter} />
          {!isBoard && <ColumnsButton all={columns} visible={visible} onChange={state.setColumns} />}
        </div>
      </div>
      {isBoard ? (
        board.error && !board.data ? (
          <ErrorState message={board.error.message} onRetry={() => void board.refetch()} />
        ) : !board.data ? (
          <SkeletonRows rows={8} />
        ) : (
          <Board
            columns={board.data.columns}
            currency={me?.workspace.defaultCurrency ?? 'USD'}
            itemName={(d) => d.name}
            disabled={!can('records.write')}
            onMove={(m) =>
              board.data?.columns.find((c) => c.stage.id === m.stageId)?.stage.category === 'LOST'
                ? setLost(m)
                : move.mutate(m)
            }
            card={(d) => (
              <div className="grid gap-1.5">
                <Link href={`/deals/${d.id}`} className="truncate font-medium hover:underline">
                  {d.name}
                </Link>
                {d.organization && <p className="truncate text-[13px] text-muted">{d.organization.name}</p>}
                <div className="flex items-center gap-2 text-[13px] text-muted">
                  <Person name={d.owner?.name} />
                  <span className="ml-auto font-medium text-ink">
                    {d.value !== null && money(d.value, d.currency, true)}
                  </span>
                </div>
              </div>
            )}
          />
        )
      ) : (
        <DataTable
          label="Deals"
          rows={list.data?.data}
          error={list.error}
          onRetry={() => void list.refetch()}
          columns={visible.flatMap((key) => columns.filter((c) => c.key === key))}
          href={(d) => `/deals/${d.id}`}
          sort={state.sort}
          onSort={(sort) => state.set({ sort })}
          empty={
            state.search || state.filter.conditions.length ? (
              <NoMatches onClear={() => state.set({ search: null, filter: null })} />
            ) : (
              <EmptyState icon={<Handshake />} title={state.archived ? 'No archived deals' : 'No deals yet'}>
                {state.archived
                  ? 'Deals you archive are kept here.'
                  : 'Open a lead and choose Create deal, or add one here.'}
              </EmptyState>
            )
          }
          paging={list.data && { ...list.data, onPage: state.setPage }}
        />
      )}
      {creating && <DealDrawer onClose={() => setCreating(false)} />}
      <LostReasonDialog
        open={!!lost}
        onClose={() => setLost(null)}
        onSave={(lostReason) => lost && move.mutate({ ...lost, lostReason })}
      />
    </>
  );
}

function DealDrawer({ deal, onClose }: { deal?: Deal; onClose: () => void }) {
  const router = useRouter();
  const can = useCan();
  const { data: me } = useMe();
  const { users, dealStages } = useLookups();
  const [custom, setCustom] = useState<CustomValues>(deal?.customFields ?? {});
  const [form, setForm] = useState({
    name: deal?.name ?? '',
    organizationId: deal?.organization?.id ?? null,
    contactId: deal?.contact?.id ?? null,
    ownerId: deal ? (deal.owner?.id ?? null) : (me?.id ?? null),
    value: deal?.value ?? null,
    currency: deal?.currency ?? me?.workspace.defaultCurrency ?? 'USD',
    expectedCloseDate: deal?.expectedCloseDate ?? null,
    probability: deal?.probability,
    description: deal?.description ?? '',
    stageId: undefined as string | undefined,
  });
  const set = (c: Partial<typeof form>) => setForm({ ...form, ...c });
  const save = useAction(
    () => {
      const { ownerId, stageId, ...rest } = form;
      const body = { ...rest, customFields: custom, ...(can('records.assign') ? { ownerId } : {}) };
      return deal
        ? api<Deal>(`/deals/${deal.id}`, { method: 'PATCH', body: { ...body, version: deal.version } })
        : api<Deal>('/deals', { method: 'POST', body: { ...body, stageId } });
    },
    {
      success: deal ? 'Deal saved' : 'Deal added',
      onSuccess: (d) => {
        onClose();
        if (!deal) router.push(`/deals/${d.id}`);
      },
    },
  );
  return (
    <Drawer
      open
      onOpenChange={onClose}
      title={deal ? 'Edit deal' : 'New deal'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {deal ? 'Save deal' : 'Add deal'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2">
          <Input autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <OrganizationPicker value={form.organizationId} onChange={(organizationId) => set({ organizationId })} />
        <ContactPicker
          value={form.contactId}
          current={deal?.contact ?? null}
          onChange={(contactId) => set({ contactId })}
        />
        <Field label={`Value (${form.currency})`}>
          <Input
            type="number"
            min="0"
            step="0.01"
            value={form.value ?? ''}
            onChange={(e) => set({ value: e.target.value === '' ? null : e.target.valueAsNumber })}
          />
        </Field>
        <Field label="Currency">
          <Input
            maxLength={3}
            value={form.currency}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="Expected close">
          <Input
            type="date"
            value={form.expectedCloseDate ?? ''}
            onChange={(e) => set({ expectedCloseDate: e.target.value || null })}
          />
        </Field>
        <Field label="Probability (%)" hint="Set by the stage unless you change it">
          <Input
            type="number"
            min="0"
            max="100"
            value={form.probability ?? ''}
            onChange={(e) => set({ probability: e.target.value === '' ? undefined : e.target.valueAsNumber })}
          />
        </Field>
        {can('records.assign') && (
          <Field label="Owner">
            <Select value={form.ownerId ?? ''} onChange={(e) => set({ ownerId: e.target.value || null })}>
              <option value="">Nobody</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!deal && (
          <Field label="Stage">
            <Select value={form.stageId ?? ''} onChange={(e) => set({ stageId: e.target.value || undefined })}>
              <option value="">First stage</option>
              {dealStages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <CustomFieldInputs
          recordType="DEAL"
          values={custom}
          onChange={setCustom}
          errors={save.error?.details?.customFields as Record<string, string> | undefined}
        />
        <Field label="Notes" className="sm:col-span-2">
          <Textarea value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
      </div>
    </Drawer>
  );
}

export function DealDetail({ id }: { id: string }) {
  const router = useRouter();
  const can = useCan();
  const { dealStages } = useLookups();
  const customFields = useCustomFields('DEAL');
  const { data: deal, error, refetch } = useApi<Deal>(`/deals/${id}`);
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null);
  const [lostStage, setLostStage] = useState<string | null>(null);
  const move = useAction(
    (body: { stageId: string; lostReason?: string }) =>
      api(`/deals/${id}/stage`, { method: 'POST', body: { ...body, version: deal?.version } }),
    { success: 'Stage updated' },
  );
  const archive = useAction(() => api(`/deals/${id}/${deal?.archivedAt ? 'restore' : 'archive'}`, { method: 'POST' }), {
    success: deal?.archivedAt ? 'Deal restored' : 'Deal archived',
  });
  const remove = useAction(() => api(`/deals/${id}`, { method: 'DELETE' }), {
    success: 'Deal deleted',
    onSuccess: () => router.replace('/deals'),
  });
  if (error && !deal) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!deal) return <SkeletonRows rows={10} />;
  const editable = can('records.write') && !deal.archivedAt;
  const link = (href: string, name: string) => (
    <Link href={href} className="link">
      {name}
    </Link>
  );
  return (
    <>
      <PageHeader
        title={deal.name}
        meta={
          <>
            <span className="text-muted">D-{String(deal.number).padStart(4, '0')}</span>
            {deal.archivedAt && <Badge tone="amber">Archived</Badge>}
          </>
        }
      >
        <StageRail stages={dealStages} current={deal.stage} className="hidden w-32 sm:inline-flex" />
        <Select
          aria-label="Stage"
          className="w-auto font-medium"
          disabled={!editable || move.isPending}
          value={deal.stage.id}
          onChange={(e) => {
            const stage = dealStages.find((s) => s.id === e.target.value);
            if (stage?.category === 'LOST') setLostStage(stage.id);
            else move.mutate({ stageId: e.target.value });
          }}
        >
          {!dealStages.some((s) => s.id === deal.stage.id) && <option value={deal.stage.id}>{deal.stage.name}</option>}
          {dealStages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {editable && (
          <Button onClick={() => setDialog('edit')}>
            <Pencil /> Edit
          </Button>
        )}
        {(can('records.archive') || can('records.delete')) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" aria-label="More actions for this deal">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {can('records.archive') && (
                <DropdownMenuItem onSelect={() => archive.mutate()}>
                  {deal.archivedAt ? <ArchiveRestore /> : <Archive />}{' '}
                  {deal.archivedAt ? 'Restore deal' : 'Archive deal'}
                </DropdownMenuItem>
              )}
              {can('records.delete') && (
                <DropdownMenuItem danger onSelect={() => setDialog('delete')}>
                  <Trash2 /> Delete deal
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>
      <RecordLayout
        side={
          <>
            <RecordAi record={deal} type="deal" />
            <Section title="Details">
              <Details
                rows={[
                  ['Value', money(deal.value, deal.currency)],
                  ['Probability', `${deal.probability}%`],
                  ['Expected close', date(deal.expectedCloseDate)],
                  ['Owner', <Person key="o" name={deal.owner?.name} />],
                  [
                    'Organization',
                    deal.organization && link(`/organizations/${deal.organization.id}`, deal.organization.name),
                  ],
                  ['Contact', deal.contact && link(`/contacts/${deal.contact.id}`, deal.contact.name)],
                  ['From lead', deal.lead && link(`/leads/${deal.lead.id}`, deal.lead.name)],
                  ...(deal.convertedAt
                    ? [
                        ['Created by', `${deal.convertedBy?.name ?? 'System'}, ${dateTime(deal.convertedAt)}`] as [
                          string,
                          string,
                        ],
                      ]
                    : []),
                  ...(deal.closedAt ? [['Closed', dateTime(deal.closedAt)] as [string, string]] : []),
                  ...(deal.lostReason ? [['Lost reason', deal.lostReason] as [string, string]] : []),
                  ...customFields.map((f): [string, React.ReactNode] => [
                    f.label,
                    showCustomValue(f, deal.customFields[f.key]),
                  ]),
                ]}
              />
              {deal.description && (
                <p className="border-t px-4 py-3 break-words whitespace-pre-wrap">{deal.description}</p>
              )}
            </Section>
          </>
        }
      >
        <RecordTabs
          tabs={['activity', 'emails', 'notes', 'tasks', 'calls', 'comments', 'files']}
          parent={{ dealId: id }}
        />
      </RecordLayout>
      {dialog === 'edit' && <DealDrawer deal={deal} onClose={() => setDialog(null)} />}
      <LostReasonDialog
        open={!!lostStage}
        onClose={() => setLostStage(null)}
        onSave={(lostReason) => lostStage && move.mutate({ stageId: lostStage, lostReason })}
      />
      <Confirm
        open={dialog === 'delete'}
        onOpenChange={(o) => setDialog(o ? 'delete' : null)}
        title={`Delete ${deal.name}?`}
        description="The deal and its own notes and tasks are removed for good. The lead it came from is kept."
        action="Delete deal"
        danger
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
