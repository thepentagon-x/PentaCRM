'use client';
import type { Paged, Task } from '@pentacrm/contracts';
import { Button, EmptyState, ErrorState, Segmented, Select, SkeletonRows } from '@pentacrm/ui';
import { CheckSquare, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/page';
import { SearchBox } from '@/components/view-tools';
import { useApi, useCan, useLookups } from '@/hooks/use-api';
import { useListState, useNew } from '@/hooks/use-list-state';
import { titleCase } from '@/lib/format';
import { TASK_STATUSES, TaskDrawer } from './task-form';
import { TaskRows } from './task-list';
import { useSearchParams } from 'next/navigation';

export function TasksPage() {
  const params = useSearchParams();
  const state = useListState('');
  const can = useCan();
  const { users } = useLookups();
  const [open, setOpen] = useState<Task | null>(null);
  const [adding, setAdding] = useNew();
  const linkedId = params.get('task');
  const linked = useApi<Task>(linkedId ? `/tasks/${linkedId}` : null);
  const scope = params.get('scope') ?? 'mine';
  const { data, error, refetch } = useApi<Paged<Task>>('/tasks', {
    scope,
    search: state.search,
    page: state.page,
    pageSize: 50,
    status: params.get('status'),
    priority: params.get('priority'),
    assigneeId: params.get('assigneeId'),
  });
  const editing = adding ? 'new' : (open ?? linked.data ?? null);
  const choose = (key: string, label: string, options: { value: string; label: string }[]) => (
    <Select
      aria-label={label}
      className="w-auto"
      value={params.get(key) ?? ''}
      onChange={(e) => state.set({ [key]: e.target.value })}
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
  return (
    <>
      <PageHeader title="Tasks">
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Plus /> New task
        </Button>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
        <Segmented
          label="Which tasks"
          value={scope}
          onChange={(v) => state.set({ scope: v, assigneeId: null })}
          options={[
            { value: 'mine', label: 'My tasks' },
            { value: 'team', label: 'Team tasks' },
            { value: 'overdue', label: 'Overdue' },
          ]}
        />
        <SearchBox label="Search tasks" value={state.search} onChange={(search) => state.set({ search })} />
        <div className="ml-auto flex flex-wrap gap-2">
          {choose(
            'status',
            'Any status',
            TASK_STATUSES.map((s) => ({ value: s, label: titleCase(s) })),
          )}
          {choose(
            'priority',
            'Any priority',
            ['HIGH', 'MEDIUM', 'LOW'].map((p) => ({ value: p, label: titleCase(p) })),
          )}
          {scope !== 'mine' &&
            can('records.read_all') &&
            choose(
              'assigneeId',
              'Anyone',
              users.map((u) => ({ value: u.id, label: u.name })),
            )}
        </div>
      </div>
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows />
      ) : data.data.length === 0 ? (
        <EmptyState icon={<CheckSquare />} title={scope === 'overdue' ? 'Nothing is overdue' : 'No tasks here'}>
          {scope === 'mine' && 'Tasks assigned to you appear here.'}
        </EmptyState>
      ) : (
        <>
          <TaskRows tasks={data.data} onOpen={setOpen} showRecord />
          {data.total > data.pageSize && (
            <nav aria-label="Pages" className="flex justify-center gap-2 p-3">
              <Button
                size="icon"
                aria-label="Previous page"
                disabled={data.page === 1}
                onClick={() => state.setPage(data.page - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon"
                aria-label="Next page"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => state.setPage(data.page + 1)}
              >
                <ChevronRight />
              </Button>
            </nav>
          )}
        </>
      )}
      {editing && (
        <TaskDrawer
          key={editing === 'new' ? 'new' : editing.id}
          task={editing === 'new' ? undefined : editing}
          onClose={() => {
            setOpen(null);
            setAdding(false);
            if (linkedId) state.set({ task: null }, true);
          }}
        />
      )}
    </>
  );
}
