'use client';
import { LEAD_FIELDS, type BulkLeadInput, type LeadBoard, type LeadListItem, type Paged } from '@pentacrm/contracts';
import {
  Badge,
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Segmented,
  Select,
  SkeletonRows,
  asTone,
  toast,
} from '@pentacrm/ui';
import {
  Archive,
  CopyCheck,
  Download,
  FileUp,
  Kanban,
  LayoutList,
  ListTodo,
  MoreHorizontal,
  Plus,
  Rows3,
  StickyNote,
  Target,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Board, type BoardMove } from '@/components/board';
import { DataTable, NoMatches } from '@/components/data-table';
import { FilterButton } from '@/components/filter-builder';
import { PageHeader } from '@/components/page';
import { ColumnsButton, SearchBox, ViewsButton } from '@/components/view-tools';
import { useCustomFields } from '@/features/crm/custom-fields';
import { AiLabelBadge } from '@/features/ai/label';
import { useAction, useApi, useCan, useLookups, useMe } from '@/hooks/use-api';
import { useListState, useNew } from '@/hooks/use-list-state';
import { api, toQueryString, type ApiError } from '@/lib/api';
import { fromLocalInput, money } from '@/lib/format';
import { FollowUp, LEAD_GROUPS, Person, leadColumns } from './columns';
import { LeadFormDrawer } from './lead-form';

export function LeadsPage() {
  const state = useListState('-createdAt');
  const can = useCan();
  const lookups = useLookups();
  const customFields = useCustomFields('LEAD');
  const [creating, setCreating] = useNew();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const board = state.layout === 'kanban';
  const { page: _page, sort: _sort, ...boardQuery } = state.query;
  const list = useApi<Paged<LeadListItem>>(board ? null : '/leads', {
    ...state.query,
    pageSize: state.layout === 'group' ? 100 : 25,
  });
  const columns = useMemo(() => leadColumns(lookups.leadStages, customFields), [lookups.leadStages, customFields]);
  const visible = state.columns ?? columns.filter((c) => !c.optional).map((c) => c.key);
  const filtered = !!state.search || state.filter.conditions.length > 0;
  const group = LEAD_GROUPS[state.groupBy || 'stage'];
  const clear = () => state.set({ search: null, filter: null });
  const exportHref = (format: string) =>
    `/api/v1/leads/export${toQueryString({ format, search: state.search, filter: state.query.filter, archived: state.query.archived })}`;

  return (
    <>
      <PageHeader title={state.archived ? 'Archived leads' : 'Leads'}>
        <Segmented
          label="Layout"
          value={state.layout}
          onChange={(layout) => state.set({ layout: layout === 'list' ? null : layout })}
          options={[
            { value: 'list', label: 'List', icon: <LayoutList /> },
            { value: 'kanban', label: 'Board', icon: <Kanban /> },
            { value: 'group', label: 'Groups', icon: <Rows3 /> },
          ]}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" aria-label="More lead actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {can('records.export') && (
              <>
                <DropdownMenuItem asChild>
                  <a href={exportHref('csv')} download>
                    <Download /> Export as CSV
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={exportHref('xlsx')} download>
                    <Download /> Export as Excel
                  </a>
                </DropdownMenuItem>
              </>
            )}
            {can('records.import') && (
              <DropdownMenuItem asChild>
                <Link href="/leads/import">
                  <FileUp /> Import leads
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href="/leads/duplicates">
                <CopyCheck /> Review duplicates
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => state.set({ archived: state.archived ? null : 'true', layout: null })}>
              <Archive /> {state.archived ? 'Show active leads' : 'Show archived leads'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {can('records.write') && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus /> New lead
          </Button>
        )}
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
        <SearchBox label="Search leads" value={state.search} onChange={(search) => state.set({ search })} />
        <ViewsButton recordType="LEAD" state={state} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {state.layout === 'group' && (
            <Select
              aria-label="Group by"
              className="w-auto"
              value={state.groupBy || 'stage'}
              onChange={(e) => state.set({ group: e.target.value })}
            >
              {Object.entries(LEAD_GROUPS).map(([key, g]) => (
                <option key={key} value={key}>
                  Group by {g.label.toLowerCase()}
                </option>
              ))}
            </Select>
          )}
          <FilterButton value={state.filter} fields={LEAD_FIELDS} onChange={state.setFilter} />
          {!board && <ColumnsButton all={columns} visible={visible} onChange={state.setColumns} />}
        </div>
      </div>

      {selected.size > 0 && !board && (
        <BulkBar ids={[...selected]} archived={state.archived} onDone={() => setSelected(new Set())} />
      )}
      {board ? (
        <LeadsBoard query={boardQuery} />
      ) : (
        <DataTable
          label="Leads"
          rows={list.data?.data}
          error={list.error}
          onRetry={() => void list.refetch()}
          columns={visible.flatMap((key) => columns.filter((c) => c.key === key))}
          href={(l) => `/leads/${l.id}`}
          rowName={(l) => l.fullName}
          sort={state.sort}
          onSort={(sort) => state.set({ sort })}
          selected={selected}
          onSelect={can('records.write') ? setSelected : undefined}
          groupBy={state.layout === 'group' ? group?.of : undefined}
          empty={
            filtered ? (
              <NoMatches onClear={clear} />
            ) : (
              <EmptyState
                icon={<Target />}
                title={state.archived ? 'No archived leads' : 'No leads yet'}
                action={
                  !state.archived &&
                  can('records.write') && <Button onClick={() => setCreating(true)}>Add a lead</Button>
                }
              >
                {state.archived
                  ? 'Leads you archive are kept here.'
                  : 'Add one by hand, import a file, or publish a form on your website.'}
              </EmptyState>
            )
          }
          paging={
            list.data && {
              page: list.data.page,
              pageSize: list.data.pageSize,
              total: list.data.total,
              onPage: state.setPage,
            }
          }
        />
      )}
      <LeadFormDrawer open={creating} onOpenChange={setCreating} />
    </>
  );
}

function LeadsBoard({ query }: { query: Record<string, string | boolean | undefined> }) {
  const can = useCan();
  const { data: me } = useMe();
  const { data, error, refetch } = useApi<LeadBoard>('/leads/board', query);
  const [pending, setPending] = useState<BoardMove | null>(null);
  const move = useAction(
    (m: BoardMove & { lostReason?: string }) => {
      const { id, ...body } = m;
      return api(`/leads/${id}/stage`, { method: 'POST', body });
    },
    {
      onSuccess: () => setPending(null),
      onError: (e: ApiError) => {
        // Shown again by the refetch in its old column, which is where the server still has it.
        void refetch();
        toast.error(e.message);
        return true;
      },
    },
  );
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows rows={8} />;

  // While a move is saving, show it where it was dropped.
  const columns = move.isPending && move.variables ? applyMove(data, move.variables) : data.columns;
  return (
    <>
      <Board
        columns={columns}
        currency={me?.workspace.defaultCurrency ?? 'USD'}
        itemName={(l) => l.fullName}
        disabled={!can('records.write')}
        onMove={(m) =>
          data.columns.find((c) => c.stage.id === m.stageId)?.stage.category === 'LOST' ? setPending(m) : move.mutate(m)
        }
        card={(l) => <LeadCard lead={l} />}
      />
      <LostReasonDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onSave={(lostReason) => pending && move.mutate({ ...pending, lostReason })}
      />
    </>
  );
}

function applyMove(board: LeadBoard, move: BoardMove): LeadBoard['columns'] {
  const item = board.columns.flatMap((c) => c.items).find((i) => i.id === move.id);
  if (!item) return board.columns;
  return board.columns.map((c) => {
    const items = c.items.filter((i) => i.id !== move.id);
    if (c.stage.id === move.stageId) {
      const at = move.afterId ? items.findIndex((i) => i.id === move.afterId) : items.length;
      items.splice(at < 0 ? items.length : at, 0, item);
    }
    return { ...c, items };
  });
}

function LeadCard({ lead: l }: { lead: LeadListItem }) {
  return (
    <div className="grid gap-1.5">
      <Link href={`/leads/${l.id}`} className="truncate font-medium hover:underline">
        {l.fullName}
      </Link>
      {l.company && <p className="truncate text-[13px] text-muted">{l.company}</p>}
      {(l.tags.length > 0 || l.aiLabel) && (
        <div className="flex flex-wrap gap-1">
          <AiLabelBadge label={l.aiLabel} />
          {l.tags.map((t) => (
            <Badge key={t.id} tone={asTone(t.color)}>
              {t.name}
            </Badge>
          ))}
        </div>
      )}
      {l.followUpAt && (
        <p className="text-[13px] text-muted">
          Follow-up: <FollowUp at={l.followUpAt} />
        </p>
      )}
      <div className="flex items-center gap-2 text-[13px] text-muted">
        <Person name={l.owner?.name} />
        <span className="ml-auto inline-flex items-center gap-2">
          {l.openTasks > 0 && (
            <span className="inline-flex items-center gap-0.5" title="Open tasks">
              <ListTodo className="size-3.5" /> {l.openTasks}
            </span>
          )}
          {l.notesCount > 0 && (
            <span className="inline-flex items-center gap-0.5" title="Notes">
              <StickyNote className="size-3.5" /> {l.notesCount}
            </span>
          )}
          {l.dealValue !== null && <span className="font-medium text-ink">{money(l.dealValue, l.currency, true)}</span>}
        </span>
      </div>
    </div>
  );
}

export function LostReasonDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Why was it lost?"
      description="Reasons are counted in the closed lost report."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!reason.trim()}
            onClick={() => {
              onSave(reason.trim());
              setReason('');
              onClose();
            }}
          >
            Mark as lost
          </Button>
        </>
      }
    >
      <Field label="Reason" required>
        <Input list="lost-reasons" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <datalist id="lost-reasons">
        {['Chose a competitor', 'Budget cut', 'No response', 'Project postponed'].map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
    </Dialog>
  );
}

function BulkBar({ ids, archived, onDone }: { ids: string[]; archived: boolean; onDone: () => void }) {
  const can = useCan();
  const lookups = useLookups();
  const [editing, setEditing] = useState(false);
  const [changes, setChanges] = useState({ sourceId: '', campaignId: '', followUpAt: '', addTags: '' });
  const run = useAction(
    (input: BulkLeadInput) =>
      api<{ updated: number; failed: { message: string }[] }>('/leads/bulk', { method: 'POST', body: input }),
    {
      onSuccess: ({ updated, failed }) => {
        if (updated) toast.success(`${updated} ${updated === 1 ? 'lead' : 'leads'} updated`);
        if (failed.length) toast.error(`${failed.length} could not be updated. ${failed[0]?.message ?? ''}`);
        setEditing(false);
        onDone();
      },
    },
  );
  return (
    <div
      role="region"
      aria-label="Actions for selected leads"
      className="flex flex-wrap items-center gap-2 border-b bg-select-soft px-4 py-2 md:px-6"
    >
      <span className="font-medium">{ids.length} selected</span>
      {!archived && can('records.assign') && (
        <Select
          aria-label="Assign selected leads"
          className="w-auto"
          value=""
          onChange={(e) =>
            run.mutate({ action: 'assign', ids, ownerId: e.target.value === 'none' ? null : e.target.value })
          }
        >
          <option value="">Assign to…</option>
          <option value="none">Nobody</option>
          {lookups.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
      )}
      {!archived && (
        <>
          <Select
            aria-label="Move selected leads"
            className="w-auto"
            value=""
            onChange={(e) => run.mutate({ action: 'move', ids, stageId: e.target.value })}
          >
            <option value="">Move to…</option>
            {lookups.leadStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Button onClick={() => setEditing(true)}>Edit fields</Button>
        </>
      )}
      {can('records.archive') && (
        <Button onClick={() => run.mutate({ action: archived ? 'restore' : 'archive', ids })}>
          {archived ? 'Restore' : 'Archive'}
        </Button>
      )}
      <Button variant="ghost" className="ml-auto" onClick={onDone}>
        Clear selection
      </Button>
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title={`Edit ${ids.length} ${ids.length === 1 ? 'lead' : 'leads'}`}
        description="Fields you leave empty are not changed."
        footer={
          <Button
            variant="primary"
            disabled={run.isPending || !Object.values(changes).some(Boolean)}
            onClick={() =>
              run.mutate({
                action: 'update',
                ids,
                changes: {
                  ...(changes.sourceId && { sourceId: changes.sourceId }),
                  ...(changes.campaignId && { campaignId: changes.campaignId }),
                  ...(changes.followUpAt && { followUpAt: fromLocalInput(changes.followUpAt) }),
                  ...(changes.addTags && {
                    addTags: changes.addTags
                      .split(',')
                      .map((t) => t.trim())
                      .filter(Boolean),
                  }),
                },
              })
            }
          >
            Save changes
          </Button>
        }
      >
        <div className="grid gap-4">
          <Field label="Source">
            <Select value={changes.sourceId} onChange={(e) => setChanges({ ...changes, sourceId: e.target.value })}>
              <option value="">Do not change</option>
              {lookups.sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Campaign">
            <Select value={changes.campaignId} onChange={(e) => setChanges({ ...changes, campaignId: e.target.value })}>
              <option value="">Do not change</option>
              {lookups.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Follow up on">
            <Input
              type="datetime-local"
              value={changes.followUpAt}
              onChange={(e) => setChanges({ ...changes, followUpAt: e.target.value })}
            />
          </Field>
          <Field label="Add tags" hint="Separate with commas">
            <Input value={changes.addTags} onChange={(e) => setChanges({ ...changes, addTags: e.target.value })} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
