'use client';
import type { Message } from '@pentacrm/contracts';
import { Button, EmptyState, ErrorState, SkeletonRows, Textarea, cn } from '@pentacrm/ui';
import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { dateTime, titleCase } from '@/lib/format';

export function ConversationView({ leadId, phone }: { leadId: string; phone: string | null }) {
  const [body, setBody] = useState('');
  const { data, error, refetch } = useApi<{ data: Message[] }>('/messages', { leadId }, { refetchInterval: 15_000 });
  const send = useAction(() => api('/messages', { method: 'POST', body: { leadId, body } }), {
    onSuccess: () => setBody(''),
  });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-4">
        {data.data.length === 0 && (
          <EmptyState icon={<MessageCircle />} title="No messages yet">
            WhatsApp messages with this person appear here.
          </EmptyState>
        )}
        {data.data.map((m) => (
          <div
            key={m.id}
            className={cn(
              'max-w-[80%] rounded-lg px-3 py-2',
              m.direction === 'OUTBOUND' ? 'self-end bg-accent-soft' : 'self-start bg-hover',
            )}
          >
            <p className="break-words whitespace-pre-wrap">{m.body}</p>
            <p className={cn('mt-0.5 text-xs', m.status === 'FAILED' ? 'text-danger' : 'text-muted')}>
              {dateTime(m.sentAt)}
              {m.direction === 'OUTBOUND' && `, ${titleCase(m.status).toLowerCase()}`}
              {m.error && `: ${m.error}`}
            </p>
          </div>
        ))}
      </div>
      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) send.mutate();
        }}
      >
        <Textarea
          aria-label="Message"
          placeholder={phone ? 'Write a message' : 'Add a phone number to this lead first'}
          disabled={!phone}
          className="min-h-9"
          rows={1}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!phone || !body.trim() || send.isPending}>
          Send
        </Button>
      </form>
    </div>
  );
}
