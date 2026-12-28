import { CircleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

/** Text and background pairs all meet 4.5:1. `solid` is for marks, not text. */
export const tones = {
  gray: { soft: 'bg-[#eceff0] text-[#48535a]', solid: 'bg-[#8a969d]' },
  blue: { soft: 'bg-[#e5effc] text-[#1b55a5]', solid: 'bg-[#257de0]' },
  teal: { soft: 'bg-[#def3ef] text-[#0b6155]', solid: 'bg-[#0e9c86]' },
  amber: { soft: 'bg-[#fdf0d5] text-[#7d4a00]', solid: 'bg-[#dd9200]' },
  violet: { soft: 'bg-[#eeeafc] text-[#5638bd]', solid: 'bg-[#6a4ce2]' },
  green: { soft: 'bg-[#e1f4e3] text-[#0b6418]', solid: 'bg-[#138a24]' },
  red: { soft: 'bg-[#fde9e8] text-[#a32327]', solid: 'bg-[#d8393c]' },
  pink: { soft: 'bg-[#fce8f1] text-[#9c2a5e]', solid: 'bg-[#d95a93]' },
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
  title,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('min-w-0 rounded-lg border bg-canvas', className)}>
      {(title || action) && (
        <header className="flex min-h-11 items-center justify-between gap-2 border-b px-4 py-1.5">
          <h2 className="text-sm font-semibold">{title}</h2>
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
  const steps = stages.filter((s) => s.category !== 'LOST').sort((a, b) => a.position - b.position);
  const lost = current.category === 'LOST';
  const reached = lost ? steps.length - 1 : steps.findIndex((s) => s.id === current.id);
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
