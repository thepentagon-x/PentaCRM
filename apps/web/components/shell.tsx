'use client';
import type { Notification, Paged, SearchResult } from '@pentacrm/contracts';
import type { Permission } from '@pentacrm/domain/permissions';
import {
  Avatar,
  Badge,
  Button,
  Command,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SkeletonRows,
  cn,
} from '@pentacrm/ui';
import {
  Bell,
  Building2,
  ChartColumn,
  CheckSquare,
  ChevronsUpDown,
  Contact,
  Handshake,
  Inbox,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Search,
  Settings,
  Target,
  UserRound,
  Workflow,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useApi, useCan, useMe } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { Logo } from './logo';
import { OPEN_NAV } from './page';

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  permission?: Permission;
}
const NAV: { label?: string; items: NavItem[] }[] = [
  {
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/tasks', label: 'Tasks', icon: CheckSquare },
      { href: '/notifications', label: 'Notifications', icon: Bell },
    ],
  },
  {
    label: 'Sell',
    items: [
      { href: '/leads', label: 'Leads', icon: Target },
      { href: '/deals', label: 'Deals', icon: Handshake },
      { href: '/contacts', label: 'Contacts', icon: Contact },
      { href: '/organizations', label: 'Organizations', icon: Building2 },
    ],
  },
  {
    label: 'Talk',
    items: [
      { href: '/email', label: 'Email', icon: Inbox },
      { href: '/messages', label: 'Messages', icon: MessageCircle },
    ],
  },
  {
    label: 'Improve',
    items: [
      { href: '/reports', label: 'Reports', icon: ChartColumn },
      { href: '/automations', label: 'Automations', icon: Workflow, permission: 'automations.manage' },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];
const RESULT_PATH = {
  lead: '/leads/',
  deal: '/deals/',
  contact: '/contacts/',
  organization: '/organizations/',
  task: '/tasks?task=',
};

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const can = useCan();
  const { data: me } = useMe();
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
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
    window.addEventListener(OPEN_NAV, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_NAV, onOpen);
    };
  }, []);

  if (!me) return <SkeletonRows />;
  return (
    <div className="flex h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {navOpen && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-ink/25 md:hidden"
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
          <Logo className="size-5" />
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
            className="flex h-8 w-full items-center gap-2 rounded-md border bg-canvas px-2.5 text-muted hover:border-line-strong"
          >
            <Search className="size-4" /> Search <kbd className="ml-auto font-sans text-xs">Ctrl K</kbd>
          </button>
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-3">
          {NAV.map((group, i) => (
            <div key={group.label ?? i} className="mt-3 first:mt-1">
              {group.label && <p className="px-2 pb-1 text-xs text-muted">{group.label}</p>}
              {group.items
                .filter((item) => !item.permission || can(item.permission))
                .map(({ href, label, icon: Icon }) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setNavOpen(false)}
                      className={cn(
                        'flex h-8 items-center gap-2.5 rounded-md px-2 text-ink/85 hover:bg-hover',
                        active && 'bg-accent-soft font-medium text-accent-strong hover:bg-accent-soft',
                      )}
                    >
                      <Icon className={cn('size-4', active ? 'text-accent' : 'text-muted')} />
                      {label}
                      {href === '/notifications' && !!unread.data?.total && (
                        <span className="ml-auto rounded-full bg-accent px-1.5 text-xs font-medium text-white">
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
            <DropdownMenuItem
              onSelect={() =>
                void api('/auth/logout', { method: 'POST' }).finally(() => window.location.assign('/login'))
              }
            >
              <LogOut /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </aside>
      <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-y-auto focus:outline-none">
        {children}
      </main>
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}

function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const { data, isFetching } = useApi<{ data: SearchResult[] }>(open && q.length > 1 ? '/search' : null, { q });
  const results = q.length > 1 ? (data?.data ?? []) : [];
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search records"
      shouldFilter={false}
      overlayClassName="fixed inset-0 z-50 bg-ink/25"
      contentClassName="pop fixed inset-x-3 top-[12vh] z-50 mx-auto max-w-xl overflow-hidden rounded-lg border bg-canvas shadow-pop"
    >
      <Command.Input
        value={text}
        onValueChange={setText}
        placeholder="Find a lead, deal, contact, organization or task"
        className="h-12 w-full border-b px-4 text-base outline-none"
      />
      <Command.List className="max-h-80 overflow-y-auto p-1.5">
        {results.map((r) => (
          <Command.Item
            key={`${r.type}-${r.id}`}
            value={`${r.type}-${r.id}`}
            onSelect={() => {
              onOpenChange(false);
              setText('');
              router.push(RESULT_PATH[r.type] + r.id);
            }}
            className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 data-[selected=true]:bg-hover"
          >
            <Avatar name={r.title} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{r.title}</span>
              {r.subtitle && <span className="block truncate text-xs text-muted">{r.subtitle}</span>}
            </span>
            <span className="text-xs text-muted capitalize">{r.type}</span>
          </Command.Item>
        ))}
        {results.length === 0 && (
          <p className="px-3 py-6 text-center text-muted">
            {q.length < 2 ? 'Type at least two characters.' : isFetching ? 'Searching…' : `Nothing matches "${q}".`}
          </p>
        )}
      </Command.List>
    </Command.Dialog>
  );
}
