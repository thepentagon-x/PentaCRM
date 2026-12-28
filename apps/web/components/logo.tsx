import { cn } from '@pentacrm/ui';

/** A pentagon made of five strokes, one per stage from new to won. */
export const Logo = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    className={cn('text-accent', className)}
    aria-hidden
    fill="none"
    strokeWidth="3"
    strokeLinecap="round"
  >
    <path d="M12 2.8 20.6 9" stroke="currentColor" />
    <path d="M21.2 11.2 18 20.4" stroke="currentColor" />
    <path d="M15.8 21.2H8.2" stroke="currentColor" opacity=".75" />
    <path d="M6 20.4 2.8 11.2" stroke="currentColor" opacity=".5" />
    <path d="M3.4 9 12 2.8" stroke="currentColor" opacity=".28" />
  </svg>
);
