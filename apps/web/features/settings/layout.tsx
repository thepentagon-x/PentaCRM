'use client';
import { EmptyState, cn } from '@pentacrm/ui';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { GuideLink, PageHeader } from '@/components/page';
import { useCan } from '@/hooks/use-api';
import { SETTINGS, pageFor } from '@/lib/pages';

export function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const can = useCan();
  const current = pageFor(pathname);
  const allowed = !current?.permission || can(current.permission);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid flex-1 content-start md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav
          aria-label="Settings"
          className="flex gap-1 overflow-x-auto border-b p-3 md:flex-col md:gap-0.5 md:border-b-0 md:pl-6"
        >
          {SETTINGS.filter((p) => !p.permission || can(p.permission)).map((p) => (
            <Link
              key={p.href}
              href={p.href}
              aria-current={p === current ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-hover [&_svg]:size-4 [&_svg]:shrink-0',
                p === current && 'bg-select-soft font-medium text-select',
              )}
            >
              <p.icon aria-hidden className={p === current ? undefined : 'text-muted'} />
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 p-4 md:px-8 md:py-5">
          {allowed ? (
            <div className="max-w-4xl">{children}</div>
          ) : (
            <EmptyState icon={<Lock />} title="Your role cannot open this page">
              Ask an admin if you need access.
            </EmptyState>
          )}
        </div>
      </div>
    </>
  );
}

export function SettingsHeading({ title, intro, action }: { title: string; intro?: string; action?: ReactNode }) {
  const page = pageFor(usePathname());
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex items-center gap-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          {page && <GuideLink topic={page.guide} about={title} />}
        </div>
        {intro && <p className="max-w-[65ch] text-muted">{intro}</p>}
      </div>
      {action}
    </div>
  );
}
