import { CircleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';
import { Hint } from './tooltip';

/** `solid` is for marks, not text. */
export const tones = {
  gray: { soft: 'bg-gray-soft text-gray-ink', solid: 'bg-gray-solid' },
  blue: { soft: 'bg-blue-soft text-blue-ink', solid: 'bg-blue-solid' },
  teal: { soft: 'bg-teal-soft text-teal-ink', solid: 'bg-teal-solid' },
  amber: { soft: 'bg-amber-soft text-amber-ink', solid: 'bg-amber-solid' },
  violet: { soft: 'bg-violet-soft text-violet-ink', solid: 'bg-violet-solid' },
  green: { soft: 'bg-green-soft text-green-ink', solid: 'bg-green-solid' },
  red: { soft: 'bg-red-soft text-red-ink', solid: 'bg-red-solid' },
  pink: { soft: 'bg-pink-soft text-pink-ink', solid: 'bg-pink-solid' },
} as const;
export type Tone = keyof typeof tones;

export const Badge = ({ tone = 'gray', className, ...props }: ComponentProps<'span'> & { tone?: Tone }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium whitespace-nowrap',
      tones[tone].soft,
      className,
    )}
    {...props}
  />
);

const AVATAR_TONES: Tone[] = ['teal', 'blue', 'violet', 'amber', 'pink', 'green'];
export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const hash = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-grid shrink-0 place-items-center rounded-full font-semibold',
        { sm: 'size-5 text-[9px]', md: 'size-7 text-[11px]', lg: 'size-10 text-sm' }[size],
        tones[AVATAR_TONES[hash % AVATAR_TONES.length] ?? 'gray'].soft,
      )}
    >
      {initials}
    </span>
  );
}

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cn('h-4 animate-pulse rounded-sm bg-hover', className)} />
);
export const SkeletonRows = ({ rows = 6 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="grid gap-3 p-4">
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} className={i % 3 === 0 ? 'w-3/4' : i % 3 === 1 ? 'w-full' : 'w-5/6'} />
    ))}
  </div>
);

interface EmptyProps {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}
export const EmptyState = ({ icon, title, children, action }: EmptyProps) => (
  <div className="grid justify-items-center gap-1 px-6 py-14 text-center">
    {icon && <div className="mb-2 text-muted [&_svg]:size-6">{icon}</div>}
    <p className="font-medium">{title}</p>
    {children && <div className="max-w-sm text-muted">{children}</div>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);
export const ErrorState = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <div role="alert">
    <EmptyState
      icon={<CircleAlert className="text-danger" />}
      title="This did not load"
      action={onRetry && <Button onClick={onRetry}>Try again</Button>}
    >
      {message}
    </EmptyState>
  </div>
);

export function Section({
  id,
  title,
  hint,
  action,
  children,
  className,
}: {
  id?: string;
  title?: ReactNode;
  /** Explains the section behind a question mark. */
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn('min-w-0 scroll-mt-4 rounded-lg border bg-canvas', className)}>
      {(title || action) && (
        <header className="flex min-h-11 items-center justify-between gap-2 border-b px-4 py-1.5">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="text-sm font-semibold">{title}</h2>
            {hint && <Hint about={typeof title === 'string' ? title : 'this section'}>{hint}</Hint>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export interface RailStage {
  id: string;
  name: string;
  color: string;
  category: string;
  position: number;
}
export const asTone = (color: string): Tone => (color in tones ? (color as Tone) : 'gray');

/**
 * The product's signature: how far a record has come, at a glance. One segment per open stage and a
 * last one for the outcome, so a lost record shows where the journey ended.
 */
export function StageRail({
  stages,
  current,
  className,
}: {
  stages: readonly RailStage[];
  current: RailStage;
  className?: string;
}) {
  const ended = (s: RailStage) => s.category === 'LOST' || s.category === 'NOT_QUALIFIED';
  const steps = stages.filter((s) => !ended(s)).sort((a, b) => a.position - b.position);
  const reached = ended(current) ? steps.length - 1 : steps.findIndex((s) => s.id === current.id);
  return (
    <span role="img" aria-label={`Stage: ${current.name}`} className={cn('inline-flex w-20 gap-0.5', className)}>
      {steps.map((s, i) => (
        <span
          key={s.id}
          className={cn('h-1.5 flex-1 rounded-full', i <= reached ? tones[asTone(current.color)].solid : 'bg-line')}
        />
      ))}
    </span>
  );
}
export const StageBadge = ({ stage }: { stage: Pick<RailStage, 'name' | 'color'> }) => (
  <Badge tone={asTone(stage.color)}>{stage.name}</Badge>
);
