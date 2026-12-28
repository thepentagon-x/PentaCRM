'use client';
import type { CreateTaskInput, Task } from '@pentacrm/contracts';
import { Button, Confirm, Drawer, Field, Input, Select, Textarea } from '@pentacrm/ui';
import { useState } from 'react';
import { useAction, useLookups, useMe } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { fromLocalInput, titleCase, toLocalInput } from '@/lib/format';

export const TASK_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const;
const REMINDERS = [
  [0, 'When it is due'],
  [15, '15 minutes before'],
  [60, '1 hour before'],
  [1440, '1 day before'],
] as const;

interface Props {
  onClose: () => void;
  task?: Task;
  parent?: { leadId?: string; dealId?: string };
}

/** Render only while open. */
export function TaskDrawer({ onClose, task, parent }: Props) {
  const { data: me } = useMe();
  const lookups = useLookups();
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState<CreateTaskInput>({
    title: task?.title ?? '',
    description: task?.description ?? '',
    status: task?.status ?? 'TODO',
    priority: task?.priority ?? 'MEDIUM',
    dueAt: task?.dueAt ?? null,
    remindBeforeMin: task ? task.remindBeforeMin : 60,
    assigneeId: task ? (task.assignee?.id ?? null) : (me?.id ?? null),
  });
  const set = (changes: Partial<CreateTaskInput>) => setForm({ ...form, ...changes });
  const save = useAction(
    () =>
      task
        ? api(`/tasks/${task.id}`, { method: 'PATCH', body: form })
        : api('/tasks', { method: 'POST', body: { ...form, ...parent } }),
    { success: task ? 'Task saved' : 'Task added', onSuccess: onClose },
  );
  const remove = useAction(() => api(`/tasks/${task?.id}`, { method: 'DELETE' }), {
    success: 'Task deleted',
    onSuccess: onClose,
  });

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={task ? 'Edit task' : 'New task'}
      description={task?.lead?.name ?? task?.deal?.name}
      footer={
        <>
          {task && (
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => setDeleting(true)}>
              Delete task
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!form.title.trim() || save.isPending} onClick={() => save.mutate()}>
            {task ? 'Save task' : 'Add task'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" required className="sm:col-span-2">
          <Input autoFocus value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label="Due">
          <Input
            type="datetime-local"
            value={toLocalInput(form.dueAt)}
            onChange={(e) => set({ dueAt: fromLocalInput(e.target.value) })}
          />
        </Field>
        <Field label="Reminder" hint={form.dueAt ? undefined : 'Needs a due date'}>
          <Select
            disabled={!form.dueAt}
            value={form.remindBeforeMin ?? ''}
            onChange={(e) => set({ remindBeforeMin: e.target.value === '' ? null : Number(e.target.value) })}
          >
            <option value="">None</option>
            {REMINDERS.map(([minutes, label]) => (
              <option key={minutes} value={minutes}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select value={form.status} onChange={(e) => set({ status: e.target.value as Task['status'] })}>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={form.priority} onChange={(e) => set({ priority: e.target.value as Task['priority'] })}>
            {(['LOW', 'MEDIUM', 'HIGH'] as const).map((p) => (
              <option key={p} value={p}>
                {titleCase(p)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Assigned to" className="sm:col-span-2">
          <Select value={form.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value || null })}>
            <option value="">Nobody</option>
            {lookups.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Details" className="sm:col-span-2">
          <Textarea value={form.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
        </Field>
      </div>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this task?"
        description="This cannot be undone."
        action="Delete task"
        danger
        onConfirm={() => remove.mutate()}
      />
    </Drawer>
  );
}
