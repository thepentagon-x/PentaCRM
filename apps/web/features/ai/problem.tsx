import type { AiAlert } from '@pentacrm/contracts';
import { cn } from '@pentacrm/ui';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

/** A problem with the AI: what it is, and what to do about it. */
export function Problem({
  alert: { level, title, message },
  className,
  children,
}: {
  alert: AiAlert;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = level === 'error' ? CircleAlert : TriangleAlert;
  return (
    <div
      role={level === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-start gap-x-2 gap-y-1 px-3 py-2 sm:flex-nowrap',
        level === 'error' ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn',
        className,
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1 basis-4/5 break-words sm:basis-0">
        <strong className="font-semibold">{title}.</strong> {message}
      </p>
      {children}
    </div>
  );
}
