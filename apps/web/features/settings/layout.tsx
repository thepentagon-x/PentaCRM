'use client';
import type { Permission } from '@pentacrm/domain/permissions';
import { EmptyState, cn } from '@pentacrm/ui';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/page';
import { useCan } from '@/hooks/use-api';

const PAGES: { href: string; label: string; permission?: Permission }[] = [
  { href: '/settings/profile', label: 'Your profile' },
  { href: '/settings/general', label: 'General', permission: 'settings.manage' },
  { href: '/settings/users', label: 'Users and teams', permission: 'users.manage' },
  { href: '/settings/roles', label: 'Roles and permissions', permission: 'roles.manage' },
  { href: '/settings/pipelines', label: 'Pipelines and stages', permission: 'settings.manage' },
  { href: '/settings/fields', label: 'Custom fields', permission: 'settings.manage' },
  { href: '/settings/sources', label: 'Sources and campaigns', permission: 'settings.manage' },
  { href: '/settings/forms', label: 'Lead forms', permission: 'forms.manage' },
  { href: '/settings/integrations', label: 'Integrations' },
  { href: '/settings/conversions', label: 'Conversion uploads', permission: 'conversions.view' },
  { href: '/settings/audit', label: 'Audit log', permission: 'audit.view' },
];

export function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const can = useCan();
  const current = PAGES.find((p) => pathname === p.href || pathname.startsWith(`${p.href}/`));
  const allowed = !current?.permission || can(current.permission);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid flex-1 content-start md:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Settings" className="flex gap-1 overflow-x-auto border-b p-3 md:flex-col md:border-b-0">
          {PAGES.filter((p) => !p.permission || can(p.permission)).map((p) => (
            <Link
              key={p.href}
              href={p.href}
              aria-current={p === current ? 'page' : undefined}
              className={cn(
                'shrink-0 rounded-md px-2.5 py-1.5 hover:bg-hover',
                p === current && 'bg-accent-soft font-medium text-accent-strong',
              )}
            >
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

export const SettingsHeading = ({ title, intro, action }: { title: string; intro?: string; action?: ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div>
      <h2 className="text-base font-semibold">{title}</h2>
      {intro && <p className="max-w-[65ch] text-muted">{intro}</p>}
    </div>
    {action}
  </div>
);
