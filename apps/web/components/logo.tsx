import { cn } from '@pentacrm/ui';

const CURVE =
  'M14.9 43.5C66.5 43 89 53 89 67.1C89 89.1 52.8 113.1 0 144C45.2 117.5 76.5 87.8 76.5 72.3C76.5 53.2 54.3 46.9 14.9 43.5Z';

/**
 * Two curves that meet. The right one is the left one turned by half, and takes the color of the text around it,
 * so it shows on light and dark pages. The outline keeps the thin ends visible at small sizes.
 */
export const Logo = ({ className, outline = 0 }: { className?: string; outline?: number }) => (
  <svg viewBox="-3 -3 176 150" className={cn('overflow-visible', className)} aria-hidden strokeWidth={outline}>
    <g className="logo-right">
      <path d={CURVE} transform="rotate(180 85 72)" fill="currentColor" stroke="currentColor" />
    </g>
    <g className="logo-left">
      <path d={CURVE} className="fill-brand stroke-brand" />
    </g>
  </svg>
);
