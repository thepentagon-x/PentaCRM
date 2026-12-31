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
  Tooltip,
  cn,
} from '@pentacrm/ui';
import { BookOpen, ChevronsUpDown, LogOut, Palette, PanelLeft, Search, Sparkles, UserRound, X } from 'lucide-react';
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

const SLIM = 'pentacrm-slim-menu';
/** Remembered in this browser, because it depends on the size of the screen. */
function useSlimMenu() {
  const [slim, setSlim] = useState(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem(SLIM) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setSlim(!slim);
    try {
      localStorage.setItem(SLIM, slim ? '0' : '1');
    } catch {
      // Storage is blocked. It then lasts until the page reloads.
    }
  };
  return [slim, toggle] as const;
}

/** In the icon-only menu, words stay for screen readers. On a phone the menu always has its words. */
const WORDS = 'md:group-data-slim/menu:sr-only';
/** The name of an icon, for as long as the menu shows only icons. */
const Tip = ({ show, label, children }: { show: boolean; label: string; children: ReactNode }) =>
  show ? (
    <Tooltip label={label} side="right">
      {children}
    </Tooltip>
  ) : (
    children
  );

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const can = useCan();
  const { data: me, error, refetch } = useMe();
  const [navOpen, setNavOpen] = useState(false);
  const [slim, toggleSlim] = useSlimMenu();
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
        data-slim={slim || undefined}
        className={cn(
          'group/menu fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r bg-shell md:visible md:static md:translate-x-0 md:data-slim:w-14.25',
          navOpen ? 'slide-in' : 'invisible -translate-x-full',
        )}
      >
        <div className="flex h-13 items-center gap-2 px-4 md:group-data-slim/menu:h-auto md:group-data-slim/menu:flex-col md:group-data-slim/menu:px-0 md:group-data-slim/menu:py-3">
          <Logo className="h-8 shrink-0" outline={18} />
          <span className={cn('truncate font-semibold', WORDS)}>{me.workspace.name}</span>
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
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto hidden md:inline-flex md:group-data-slim/menu:ml-0"
            aria-label="Wide menu"
            tip={slim ? 'Show names in the menu' : 'Show only icons'}
            aria-expanded={!slim}
            onClick={toggleSlim}
          >
            <PanelLeft />
          </Button>
        </div>
        <div className="px-3 pb-2">
          <Tip show={slim} label="Search (Ctrl K)">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="relative flex h-7.5 w-full items-center gap-2.5 rounded-md px-2 font-medium text-muted hover:bg-hover"
            >
              <Search className="size-4 shrink-0" /> <span className={WORDS}>Search</span>{' '}
              <kbd className={cn('ml-auto font-sans text-xs', WORDS)}>Ctrl K</kbd>
            </button>
          </Tip>
          {ai.isOn && (
            <Tip show={slim} label="Ask the assistant">
              <button
                type="button"
                onClick={() => {
                  setNavOpen(false);
                  setAskOpen(true);
                }}
                className="relative flex h-7.5 w-full items-center gap-2.5 rounded-md px-2 font-medium text-muted hover:bg-hover"
              >
                <Sparkles className="size-4 shrink-0" /> <span className={WORDS}>Ask the assistant</span>
              </button>
            </Tip>
          )}
        </div>
        <nav
          aria-label="Main"
          className="flex-1 overflow-y-auto px-3 pb-3 md:group-data-slim/menu:[scrollbar-width:none]"
        >
          {MENU.map((group, i) => (
            <div
              key={group.label ?? i}
              className="relative mt-3 first:mt-1 md:group-data-slim/menu:not-first:border-t md:group-data-slim/menu:not-first:pt-3"
            >
              {group.label && <p className={cn('px-2 pb-1 text-xs font-medium text-muted', WORDS)}>{group.label}</p>}
              {group.pages
                .filter((page) => !page.permission || can(page.permission))
                .map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Tip key={href} show={slim} label={label}>
                      <Link
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setNavOpen(false)}
                        className={cn(
                          'relative flex h-7.5 items-center gap-2.5 rounded-md px-2 font-medium text-ink/80 hover:bg-hover',
                          active && 'bg-select-soft text-select hover:bg-select-soft',
                        )}
                      >
                        <Icon className={cn('size-4 shrink-0', active ? 'text-select' : 'text-muted')} />
                        <span className={WORDS}>{label}</span>
                        {href === '/notifications' && !!unread.data?.total && (
                          <span className="ml-auto rounded-full bg-mark px-1.5 text-xs font-medium text-on-fill md:group-data-slim/menu:absolute md:group-data-slim/menu:-top-1 md:group-data-slim/menu:-right-1.5 md:group-data-slim/menu:px-1 md:group-data-slim/menu:text-[10px]">
                            {Math.min(unread.data.total, 99)}
                          </span>
                        )}
                      </Link>
                    </Tip>
                  );
                })}
            </div>
          ))}
        </nav>
        <DropdownMenu>
          <DropdownMenuTrigger className="relative flex items-center gap-2 border-t px-4 py-2.5 text-left hover:bg-hover md:group-data-slim/menu:justify-center md:group-data-slim/menu:px-0">
            <Avatar name={me.name} />
            <span className={cn('min-w-0 flex-1 leading-tight', WORDS)}>
              <span className="block truncate font-medium">{me.name}</span>
              <span className="block truncate text-xs text-muted">{me.role.name}</span>
            </span>
            <ChevronsUpDown className="size-4 text-muted md:group-data-slim/menu:hidden" />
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
