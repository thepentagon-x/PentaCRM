'use client';
import type { Activity, Notification, Paged } from '@pentacrm/contracts';
import {
  Button,
  EmptyState,
  ErrorState,
  SkeletonRows,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from '@pentacrm/ui';
import { Bell, CheckCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader } from '@/components/page';
import { Timeline } from '@/features/records/tabs';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { safeNext } from '@/lib/safe-next';

export function NotificationsPage() {
  const read = useAction((ids?: string[]) => api('/notifications/read', { method: 'POST', body: { ids } }));
  return (
    <>
      <PageHeader title="Activity and notifications">
        <Button onClick={() => read.mutate(undefined)}>
          <CheckCheck /> Mark all as read
        </Button>
      </PageHeader>
      <Tabs defaultValue="notifications">
        <TabsList aria-label="Feeds">
          <TabsTrigger value="notifications">For you</TabsTrigger>
          <TabsTrigger value="activity">Recent activity</TabsTrigger>
        </TabsList>
        <TabsContent value="notifications">
          <Notifications onRead={(id) => read.mutate([id])} />
        </TabsContent>
        <TabsContent value="activity">
          <RecentActivity />
        </TabsContent>
      </Tabs>
    </>
  );
}

function Notifications({ onRead }: { onRead: (id: string) => void }) {
  const router = useRouter();
  const [size, setSize] = useState(50);
  const { data, error, refetch } = useApi<Paged<Notification>>('/notifications', { pageSize: size });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows />;
  if (!data.data.length)
    return (
      <EmptyState icon={<Bell />} title="You are up to date">
        You are told here when a lead is assigned to you, a task is due or someone mentions you.
      </EmptyState>
    );
  return (
    <>
      <ul>
        {data.data.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className={cn(
                'flex w-full items-start gap-3 border-b px-4 py-3 text-left hover:bg-shell md:px-6',
                !n.readAt && 'bg-accent-soft/40',
              )}
              onClick={() => {
                if (!n.readAt) onRead(n.id);
                if (n.link) router.push(safeNext(n.link));
              }}
            >
              <span
                aria-hidden
                className={cn('mt-2 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-accent')}
              />
              <span className="min-w-0 flex-1">
                <span className={cn('block', !n.readAt && 'font-medium')}>
                  {!n.readAt && <span className="sr-only">Unread: </span>}
                  {n.title}
                </span>
                {n.body && <span className="block truncate text-muted">{n.body}</span>}
              </span>
              <span className="shrink-0 text-[13px] text-muted">{relative(n.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      {data.total > size && size < 100 && (
        <Button variant="ghost" className="mx-auto my-3 flex" onClick={() => setSize(100)}>
          Show older notifications
        </Button>
      )}
    </>
  );
}

function RecentActivity() {
  const { data, error, refetch } = useApi<Paged<Activity>>('/activities', { pageSize: 100 });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows />;
  return data.data.length ? <Timeline items={data.data} showRecord /> : <EmptyState title="No activity yet" />;
}
