'use client';
import { Button } from '@pentacrm/ui';
import { CircleHelp, Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { MENU, pageFor } from '@/lib/pages';

export const OPEN_NAV = 'pentacrm:open-nav';

export const GuideLink = ({ topic, about }: { topic: string; about: string }) => (
  <Button asChild variant="ghost" size="icon-sm" aria-label={`Guide: ${about}`} tip={`How this works: ${about}`}>
    <Link href={`/guide#${topic}`}>
      <CircleHelp />
    </Link>
  </Button>
);

/** The page's own icon, explanation and guide topic come from lib/pages.ts. */
export function PageHeader({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  const pathname = usePathname();
  const page = pageFor(pathname);
  const isTop = MENU.some((g) => g.pages.some((p) => p === page)) && page?.href === pathname;
  const parent = isTop ? undefined : MENU.flatMap((g) => g.pages).find((p) => pathname.startsWith(`${p.href}/`));
  const inSettings = parent?.href === '/settings';
  const intro = inSettings ? parent.intro : page?.href === pathname ? page.intro : undefined;
  const Icon = (inSettings ? parent : page)?.icon;
  return (
    <header className="shrink-0 px-4 pt-3 pb-3 md:px-6 md:pt-7">
      {parent && !inSettings && (
        <Link
          href={parent.href}
          className="mb-1 hidden w-fit items-center gap-1.5 rounded-sm text-[13px] text-muted hover:text-ink md:flex"
        >
          <parent.icon className="size-3.5" /> All {parent.label.toLowerCase()}
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          aria-label="Open navigation"
          onClick={() => window.dispatchEvent(new Event(OPEN_NAV))}
        >
          <Menu />
        </Button>
        {Icon && <Icon aria-hidden className="hidden size-7 shrink-0 text-muted md:block" strokeWidth={1.6} />}
        <h1 className="min-w-0 truncate text-xl font-bold tracking-tight md:text-[1.75rem] md:leading-9">{title}</h1>
        {meta}
        {page && !inSettings && page.href !== '/guide' && (
          <GuideLink topic={page.guide} about={page.label.toLowerCase()} />
        )}
        {intro && <p className="w-full text-muted md:order-last">{intro}</p>}
        <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </header>
  );
}
