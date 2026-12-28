'use client';
import { Button } from '@pentacrm/ui';
import { Menu } from 'lucide-react';
import type { ReactNode } from 'react';

export const OPEN_NAV = 'pentacrm:open-nav';

export function PageHeader({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 md:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="md:hidden"
        aria-label="Open navigation"
        onClick={() => window.dispatchEvent(new Event(OPEN_NAV))}
      >
        <Menu />
      </Button>
      <h1 className="min-w-0 truncate text-lg font-semibold">{title}</h1>
      {meta}
      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}
