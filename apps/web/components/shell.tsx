'use client';
import type { Notification, Paged } from '@pentacrm/contracts';
import {
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ErrorState,
  cn,
} from '@pentacrm/ui';
import { BookOpen, ChevronsUpDown, LogOut, Palette, Search, Sparkles, UserRound, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Assistant } from '@/features/ai/assistant';
import { AiAlertBar } from '@/features/ai/alert-bar';
import { OPEN_ASSISTANT, useAi } from '@/features/ai/use-ai';
import { GlobalSearch } from '@/features/search/global-search';
import { useApi, useCan, useMe } from '@/hooks/use-api';
import { showAppearance } from '@/hooks/use-appearance';
import { logOut } from '@/lib/api';
import { MENU } from '@/lib/pages';
import { Logo } from './logo';
import { OPEN_NAV } from './page';
import { Preloader } from './preloader';

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const can = useCan();
  const { data: me, error, refetch } = useMe();
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const ai = useAi();
  const unread = useApi<Paged<Notification>>(
    '/notifications',
    { unread: true, pageSize: 1 },
    { refetchInterval: 30_000 },
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    const onOpen = () => setNavOpen(true);
    window.addEventListener('keydown', onKey);
    const onAsk = () => setAskOpen(true);
    window.addEventListener(OPEN_NAV, onOpen);
    window.addEventListener(OPEN_ASSISTANT, onAsk);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_NAV, onOpen);
      window.removeEventListener(OPEN_ASSISTANT, onAsk);
    };
  }, []);

  // Someone else's look may be on the page: another person on this computer, or a change on another device.
  const look = me?.appearance;
  useEffect(() => {
    if (look) showAppearance(look);
  }, [look]);

  // Signed out: the page is already on its way to the login page.
  if (!me && error && error.status !== 401)
    return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!me) return <Preloader />;
  return (
    <div className="flex h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-on-fill focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {navOpen && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-scrim md:hidden"
          onClick={() => setNavOpen(false)}
        />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r bg-shell md:static md:visible md:translate-x-0',
          navOpen ? 'slide-in' : 'invisible -translate-x-full',
        )}
      >
        <div className="flex h-13 items-center gap-2 px-4">
          <Logo className="w-6 shrink-0" outline={5} />
          <span className="truncate font-semibold">{me.workspace.name}</span>
          {me.workspace.demoMode && <Badge tone="amber">Demo</Badge>}
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto md:hidden"
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
          >
            <X />
          </Button>
        </div>
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-7.5 w-full items-center gap-2.5 rounded-md px-2 font-medium text-muted hover:bg-hover"
          >
            <Search className="size-4" /> Search <kbd className="ml-auto font-sans text-xs">Ctrl K</kbd>
          </button>
          {ai.isOn && (
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                setAskOpen(true);
              }}
              className="flex h-7.5 w-full items-center gap-2.5 rounded-md px-2 font-medium text-muted hover:bg-hover"
            >
              <Sparkles className="size-4" /> Ask the assistant
            </button>
          )}
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-3">
          {MENU.map((group, i) => (
            <div key={group.label ?? i} className="mt-3 first:mt-1">
              {group.label && <p className="px-2 pb-1 text-xs font-medium text-muted">{group.label}</p>}
              {group.pages
                .filter((page) => !page.permission || can(page.permission))
                .map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setNavOpen(false)}
                      className={cn(
                        'flex h-7.5 items-center gap-2.5 rounded-md px-2 font-medium text-ink/80 hover:bg-hover',
                        active && 'bg-select-soft text-select hover:bg-select-soft',
                      )}
                    >
                      <Icon className={cn('size-4', active ? 'text-select' : 'text-muted')} />
                      {label}
                      {href === '/notifications' && !!unread.data?.total && (
                        <span className="ml-auto rounded-full bg-mark px-1.5 text-xs font-medium text-on-fill">
                          {Math.min(unread.data.total, 99)}
                        </span>
                      )}
                    </Link>
                  );
                })}
            </div>
          ))}
        </nav>
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2 border-t px-4 py-2.5 text-left hover:bg-hover">
            <Avatar name={me.name} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-medium">{me.name}</span>
              <span className="block truncate text-xs text-muted">{me.role.name}</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-52">
            <DropdownMenuItem onSelect={() => router.push('/settings/profile')}>
              <UserRound /> Your profile
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push('/settings/appearance')}>
              <Palette /> Appearance
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push('/guide')}>
              <BookOpen /> User guide
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={logOut}>
              <LogOut /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </aside>
      <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-y-auto focus:outline-none">
        <AiAlertBar />
        {children}
      </main>
      <Assistant open={askOpen} onOpenChange={setAskOpen} />
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
