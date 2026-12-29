import { cn } from '@pentacrm/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** A large button for the dark ground of the home and 404 pages. */
export const BrandLink = ({ href, quiet, children }: { href: string; quiet?: boolean; children: ReactNode }) => (
  <Link
    href={href}
    className={cn(
      'inline-flex h-10 items-center rounded-md px-4 text-[15px] font-medium transition-colors',
      quiet ? 'text-white hover:bg-white/10' : 'bg-white text-brand-ground hover:bg-white/85',
    )}
  >
    {children}
  </Link>
);
