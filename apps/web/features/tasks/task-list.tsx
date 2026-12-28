'use client';
import type { Task } from '@pentacrm/contracts';
import { Badge, Checkbox, cn } from '@pentacrm/ui';
import Link from 'next/link';
import { Person } from '@/features/leads/columns';
import { useAction } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { relative, titleCase } from '@/lib/format';

export const PRIORITY_TONE = { LOW: 'gray', MEDIUM: 'blue', HIGH: 'red' } as const;

export function TaskRows({
  tasks,
  onOpen,
  showRecord,
}: {
  tasks: Task[];
  onOpen: (task: Task) => void;
  showRecord?: boolean;
}) {
  const toggle = useAction((t: Task) =>
    api(`/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'DONE' ? 'TODO' : 'DONE' } }),
  );
  return (
    <ul>
      {tasks.map((t) => {
        const record = t.lead
          ? { href: `/leads/${t.lead.id}`, name: t.lead.name }
          : t.deal
            ? { href: `/deals/${t.deal.id}`, name: t.deal.name }
            : null;
        return (
          <li key={t.id} className="flex items-start gap-3 border-b px-4 py-2.5 last:border-b-0">
            <Checkbox
              className="mt-1"
              aria-label={`Mark "${t.title}" as done`}
              checked={t.status === 'DONE'}
              disabled={t.status === 'CANCELLED'}
              onCheckedChange={() => toggle.mutate(t)}
            />
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className={cn(
                  'text-left hover:underline',
                  (t.status === 'DONE' || t.status === 'CANCELLED') && 'text-muted line-through',
                )}
                onClick={() => onOpen(t)}
              >
                {t.title}
              </button>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                {t.dueAt && (
                  <span className={cn(t.isOverdue && 'font-medium text-danger')}>
                    {t.isOverdue ? `Overdue, due ${relative(t.dueAt)}` : `Due ${relative(t.dueAt)}`}
                  </span>
                )}
                {showRecord && record && (
                  <Link href={record.href} className="hover:underline">
                    {record.name}
                  </Link>
                )}
                {t.assignee && <Person name={t.assignee.name} />}
              </div>
            </div>
            {t.status !== 'TODO' && t.status !== 'DONE' && <Badge>{titleCase(t.status)}</Badge>}
            {t.priority !== 'MEDIUM' && <Badge tone={PRIORITY_TONE[t.priority]}>{titleCase(t.priority)}</Badge>}
          </li>
        );
      })}
    </ul>
  );
}
