'use client';
import type { Conversation } from '@pentacrm/contracts';
import { Avatar, Badge, Button, EmptyState, ErrorState, SkeletonRows, cn } from '@pentacrm/ui';
import { ArrowLeft, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/page';
import { useApi } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { relative } from '@/lib/format';
import { ConversationView } from './conversation';

export function MessagesPage() {
  const { set } = useListState('');
  const leadId = useSearchParams().get('lead');
  const { data, error, refetch } = useApi<{ data: Conversation[] }>('/messages/conversations', undefined, {
    refetchInterval: 15_000,
  });
  const current = data?.data.find((c) => c.lead.id === leadId);
  return (
    <>
      <PageHeader title="Messages" />
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows />
      ) : data.data.length === 0 ? (
        <EmptyState icon={<MessageCircle />} title="No conversations yet">
          Messages arrive here once WhatsApp is connected in Integrations.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1">
          <ul className={cn('w-full overflow-y-auto border-r md:block md:w-80', current && 'hidden')}>
            {data.data.map((c) => (
              <li key={c.lead.id}>
                <button
                  type="button"
                  aria-current={c.lead.id === leadId || undefined}
                  onClick={() => set({ lead: c.lead.id })}
                  className={cn(
                    'flex w-full items-center gap-3 border-b px-4 py-2.5 text-left hover:bg-shell',
                    c.lead.id === leadId && 'bg-select-soft',
                  )}
                >
                  <Avatar name={c.lead.name} />
                  <span className="min-w-0 flex-1">
                    <span className="flex justify-between gap-2">
                      <span className="truncate font-medium">{c.lead.name}</span>
                      <span className="shrink-0 text-xs text-muted">{relative(c.last.sentAt)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="flex-1 truncate text-[13px] text-muted">{c.last.body}</span>
                      {c.unanswered && <Badge tone="amber">Reply</Badge>}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <section className={cn('min-w-0 flex-1 flex-col md:flex', current ? 'flex' : 'hidden')}>
            {current ? (
              <>
                <header className="flex items-center gap-2 border-b px-4 py-2">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="md:hidden"
                    aria-label="Back to conversations"
                    onClick={() => set({ lead: null })}
                  >
                    <ArrowLeft />
                  </Button>
                  <Link href={`/leads/${current.lead.id}`} className="font-medium hover:underline">
                    {current.lead.name}
                  </Link>
                  <span className="text-muted">{current.phone}</span>
                </header>
                <ConversationView key={current.lead.id} leadId={current.lead.id} phone={current.phone} />
              </>
            ) : (
              <EmptyState icon={<MessageCircle />} title="Choose a conversation" />
            )}
          </section>
        </div>
      )}
    </>
  );
}
