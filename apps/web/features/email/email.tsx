'use client';
import type { Connector, EmailMessage, MailFolder, Paged, Thread, ThreadListItem } from '@pentacrm/contracts';
import { Avatar, Badge, Button, EmptyState, ErrorState, Segmented, SkeletonRows, cn } from '@pentacrm/ui';
import DOMPurify from 'dompurify';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Inbox, MailOpen, Paperclip, Plus, Reply } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/page';
import { SearchBox } from '@/components/view-tools';
import { useAction, useApi } from '@/hooks/use-api';
import { useListState, useNew } from '@/hooks/use-list-state';
import { api } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { Composer, type ComposeDraft } from './composer';

export function InboxPage() {
  const state = useListState('');
  const params = useSearchParams();
  const folder = (params.get('folder') ?? 'inbox') as MailFolder;
  const unread = params.get('unread') === 'true';
  const [composing, setComposing] = useNew();
  const { data, error, refetch } = useApi<Paged<ThreadListItem>>(
    '/emails/threads',
    { folder, search: state.search, unread: unread || undefined, page: state.page },
    { refetchInterval: 30_000 },
  );
  return (
    <>
      <PageHeader title="Email">
        <Button variant="primary" onClick={() => setComposing(true)}>
          <Plus /> New email
        </Button>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
        <Segmented
          label="Folder"
          value={folder}
          onChange={(v) => state.set({ folder: v })}
          options={[
            { value: 'inbox', label: 'Inbox' },
            { value: 'sent', label: 'Sent' },
            { value: 'drafts', label: 'Drafts' },
          ]}
        />
        <SearchBox label="Search email" value={state.search} onChange={(search) => state.set({ search })} />
        <Button
          variant="ghost"
          aria-pressed={unread}
          className={unread ? 'bg-select-soft text-select' : undefined}
          onClick={() => state.set({ unread: unread ? null : 'true' })}
        >
          Unread only
        </Button>
      </div>
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows />
      ) : data.data.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={
            state.search || unread
              ? 'No email matches'
              : folder === 'inbox'
                ? 'Your inbox is empty'
                : folder === 'sent'
                  ? 'Nothing sent yet'
                  : 'No drafts'
          }
        >
          {folder === 'inbox' && !state.search && !unread && <EmptyInbox />}
        </EmptyState>
      ) : (
        <ul>
          {data.data.map((t) => {
            const record = t.lead ?? t.deal ?? t.contact;
            return (
              <li key={t.id} className="border-b">
                <Link
                  href={`/email/${t.id}`}
                  className={cn(
                    'flex items-center gap-3 px-4 py-2.5 hover:bg-shell md:px-6',
                    !t.isRead && 'bg-select-soft/40',
                  )}
                >
                  <Avatar name={record?.name ?? t.participants[0] ?? '?'} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className={cn('truncate', !t.isRead && 'font-semibold')}>
                        {record?.name ?? t.participants.join(', ')}
                      </span>
                      {t.messageCount > 1 && <span className="text-xs text-muted">{t.messageCount}</span>}
                      {t.hasDraft && <Badge tone="amber">Draft</Badge>}
                      {!t.isRead && <span className="sr-only">Unread</span>}
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[13px] text-muted">
                        {t.hasAttachments && <Paperclip aria-label="Has attachments" className="size-3.5" />}
                        {relative(t.lastMessageAt)}
                      </span>
                    </span>
                    <span className="block truncate">
                      <span className={cn(!t.isRead && 'font-medium')}>{t.subject || 'No subject'}</span>{' '}
                      <span className="text-muted">{t.snippet}</span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {data && data.total > data.pageSize && (
        <nav aria-label="Pages" className="flex justify-center gap-2 p-3">
          <Button
            size="icon"
            aria-label="Newer"
            disabled={data.page === 1}
            onClick={() => state.setPage(data.page - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon"
            aria-label="Older"
            disabled={data.page * data.pageSize >= data.total}
            onClick={() => state.setPage(data.page + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
      {composing && <Composer draft={{}} onClose={() => setComposing(false)} />}
    </>
  );
}

const reSubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

export function ThreadPage({ id }: { id: string }) {
  const { data: t, error, refetch } = useApi<Thread>(`/emails/threads/${id}`, undefined, { refetchInterval: 30_000 });
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const mark = useAction((isRead: boolean) => api(`/emails/threads/${id}`, { method: 'PATCH', body: { isRead } }));
  const discard = useAction((messageId: string) => api(`/emails/${messageId}`, { method: 'DELETE' }), {
    success: 'Draft discarded',
  });
  const { mutate } = mark;
  // Only on opening: "Mark as unread" must stay unread while the page is still showing.
  const opened = t?.id;
  const wasUnread = t ? !t.isRead : false;
  useEffect(() => {
    if (opened && wasUnread) mutate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  if (error && !t) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!t) return <SkeletonRows />;

  const link = { threadId: t.id, leadId: t.lead?.id, dealId: t.deal?.id, contactId: t.contact?.id };
  const reply = () => {
    const last = t.messages.filter((m) => m.status !== 'DRAFT').at(-1);
    if (last)
      setDraft({
        ...link,
        to: last.direction === 'INBOUND' ? [last.fromAddress] : last.to,
        subject: reSubject(t.subject),
      });
  };
  const edit = (m: EmailMessage) =>
    setDraft({
      ...link,
      draftId: m.id,
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      subject: m.subject,
      body: m.bodyText,
      attachments: m.attachments,
    });
  return (
    <>
      <PageHeader
        title={t.subject || 'No subject'}
        meta={
          <span className="flex gap-3">
            {(
              [
                ['lead', t.lead],
                ['deal', t.deal],
                ['contact', t.contact],
              ] as const
            ).map(
              ([type, r]) =>
                r && (
                  <Link key={type} href={`/${type}s/${r.id}`} className="link">
                    {r.name}
                  </Link>
                ),
            )}
          </span>
        }
      >
        <Button asChild variant="ghost" className="md:hidden">
          <Link href="/email">
            <ArrowLeft /> Inbox
          </Link>
        </Button>
        <Button onClick={() => mark.mutate(!t.isRead)}>
          <MailOpen /> {t.isRead ? 'Mark as unread' : 'Mark as read'}
        </Button>
        <Button variant="primary" onClick={reply}>
          <Reply /> Reply
        </Button>
      </PageHeader>
      <ol className="mx-auto grid w-full max-w-3xl gap-3 p-4 md:p-6">
        {t.messages.map((m) => (
          <li key={m.id} className="rounded-lg border">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5">
              <Avatar name={m.fromName ?? m.fromAddress} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{m.fromName ?? m.fromAddress}</p>
                <p className="truncate text-[13px] text-muted">
                  To {m.to.join(', ') || 'nobody yet'}
                  {m.cc.length > 0 && `, cc ${m.cc.join(', ')}`}
                </p>
              </div>
              {m.status === 'DRAFT' ? (
                <span className="flex items-center gap-1">
                  <Badge tone="amber">Draft</Badge>
                  <Button size="sm" onClick={() => edit(m)}>
                    Edit draft
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => discard.mutate(m.id)}>
                    Discard
                  </Button>
                </span>
              ) : (
                <span className="text-[13px] text-muted">
                  {m.status === 'QUEUED' && 'Sending. '}
                  {m.sentAt && dateTime(m.sentAt)}
                </span>
              )}
            </header>
            {m.status === 'FAILED' && (
              <p role="alert" className="bg-danger-soft px-4 py-2 text-danger">
                Not sent. {m.error}
              </p>
            )}
            <MessageBody message={m} />
            {m.attachments.length > 0 && (
              <ul className="flex flex-wrap gap-2 border-t px-4 py-2.5">
                {m.attachments.map((a) => (
                  <li key={a.id}>
                    <Button asChild size="sm">
                      <a href={`/api/v1/attachments/${a.id}/download`} download>
                        <Download /> {a.fileName}
                      </a>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {draft && (
        <Composer draft={draft} title={draft.draftId ? 'Edit draft' : 'Reply'} onClose={() => setDraft(null)} />
      )}
    </>
  );
}

/**
 * Opening mail must tell the sender nothing. Cleaning removes tags that a content policy does not
 * cover, such as preconnect links; the sandbox stops scripts and the policy stops remote content.
 */
const frame = (html: string) =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta http-equiv="x-dns-prefetch-control" content="off"><base target="_blank"><body style="font:14px sans-serif;margin:16px">${DOMPurify.sanitize(html, { FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select'] })}`;
function MessageBody({ message: m }: { message: EmailMessage }) {
  const [formatted, setFormatted] = useState(false);
  return (
    <>
      {formatted && m.bodyHtml ? (
        <iframe
          title="Formatted message"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          srcDoc={frame(m.bodyHtml)}
          // Mail is written for a white page.
          style={{ colorScheme: 'light' }}
          className="h-96 w-full bg-white"
        />
      ) : (
        <div className="px-4 py-3 break-words whitespace-pre-wrap">{m.bodyText}</div>
      )}
      {m.bodyHtml && (
        <button
          type="button"
          className="px-4 pb-3 text-[13px] text-muted hover:text-ink"
          onClick={() => setFormatted(!formatted)}
        >
          {formatted ? 'Show plain text' : 'Show formatting, without remote images'}
        </button>
      )}
    </>
  );
}

function EmptyInbox() {
  const { data } = useApi<Connector>('/connectors/gmail');
  if (data?.teamMailbox) return <>Email from your leads to {data.teamMailbox} appears here.</>;
  return (
    <>
      Connect your mailbox in{' '}
      <Link href="/settings/integrations" className="link">
        Integrations
      </Link>{' '}
      to see your email here.
    </>
  );
}
