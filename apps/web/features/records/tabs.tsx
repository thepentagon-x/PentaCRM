'use client';
import type {
  Activity,
  Attachment,
  Call,
  Comment,
  Conversion,
  Note,
  Paged,
  ParentRef,
  Task,
  ThreadListItem,
} from '@pentacrm/contracts';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Select,
  SkeletonRows,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@pentacrm/ui';
import {
  ArrowRightLeft,
  CheckSquare,
  CircleDot,
  Download,
  FileUp,
  Lock,
  Mail,
  MessageCircle,
  MessageSquare,
  Paperclip,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Plus,
  StickyNote,
  Trash2,
  UserRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { CONVERSION_TONE, MILESTONE_LABEL } from '@/features/conversions/labels';
import { Composer } from '@/features/email/composer';
import { ConversationView } from '@/features/messages/conversation';
import { TaskDrawer } from '@/features/tasks/task-form';
import { TaskRows } from '@/features/tasks/task-list';
import { useAction, useApi, useCan, useLookups } from '@/hooks/use-api';
import { api, type Query } from '@/lib/api';
import { dateTime, duration, fileSize, fromLocalInput, money, relative, titleCase, toLocalInput } from '@/lib/format';

export type TabKey =
  'activity' | 'emails' | 'messages' | 'notes' | 'tasks' | 'calls' | 'comments' | 'files' | 'conversions';
const LABELS: Record<TabKey, string> = {
  activity: 'Activity',
  emails: 'Emails',
  messages: 'Messages',
  notes: 'Notes',
  tasks: 'Tasks',
  calls: 'Calls',
  comments: 'Comments',
  files: 'Attachments',
  conversions: 'Conversions',
};
interface TabProps {
  parent: ParentRef;
  email?: string | null;
  phone?: string | null;
}

/** The working area of a lead, deal, contact or organization. */
export function RecordTabs({ tabs, ...props }: TabProps & { tabs: TabKey[] }) {
  const content: Record<TabKey, ReactNode> = {
    activity: <ActivityTab {...props} />,
    emails: <EmailsTab {...props} />,
    messages: props.parent.leadId ? (
      <ConversationView leadId={props.parent.leadId} phone={props.phone ?? null} />
    ) : null,
    notes: <NotesTab {...props} />,
    tasks: <TasksTab {...props} />,
    calls: <CallsTab {...props} />,
    comments: <CommentsTab {...props} />,
    files: <FilesTab {...props} />,
    conversions: <ConversionsTab {...props} />,
  };
  return (
    <Tabs defaultValue={tabs[0]} className="flex min-w-0 flex-1 flex-col">
      <TabsList aria-label="Record history">
        {tabs.map((t) => (
          <TabsTrigger key={t} value={t}>
            {LABELS[t]}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t} value={t} className="flex flex-1 flex-col">
          {content[t]}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function Loaded<T>({
  path,
  query,
  empty,
  refetchInterval,
  children,
}: {
  path: string;
  query: Query;
  refetchInterval?: number;
  empty: ReactNode;
  children: (rows: T[]) => ReactNode;
}) {
  const { data, error, refetch } = useApi<{ data: T[] }>(path, query, { refetchInterval });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows rows={5} />;
  return data.data.length ? children(data.data) : empty;
}
const Bar = ({ children }: { children: ReactNode }) => (
  <div className="flex justify-end border-b px-4 py-2">{children}</div>
);

const ICONS: [prefix: string, icon: LucideIcon][] = [
  ['email', Mail],
  ['call', Phone],
  ['note', StickyNote],
  ['task', CheckSquare],
  ['comment', MessageSquare],
  ['message', MessageCircle],
  ['attachment', Paperclip],
  ['lead.assigned', UserRound],
  ['deal.assigned', UserRound],
  ['lead.stage', ArrowRightLeft],
  ['deal.stage', ArrowRightLeft],
  ['automation', Zap],
  ['conversion', Zap],
];
const iconFor = (type: string) => ICONS.find(([prefix]) => type.startsWith(prefix))?.[1] ?? CircleDot;

export function Timeline({ items, showRecord }: { items: Activity[]; showRecord?: boolean }) {
  return (
    <ol className="px-4 py-3">
      {items.map((a, i) => {
        const Icon = iconFor(a.type);
        const detail = typeof a.data.detail === 'string' ? a.data.detail : null;
        return (
          <li key={a.id} className="relative flex gap-3 pb-4 last:pb-0">
            {i < items.length - 1 && <span aria-hidden className="absolute top-7 bottom-0 left-3.5 w-px bg-line" />}
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-hover">
              {/* The icon is chosen from a fixed list above. */}
              <Icon className="size-3.5 text-muted" />
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="break-words">
                <span className="font-medium">{a.actor?.name ?? 'System'}</span> {a.summary}
                {typeof a.data.via === 'string' && (
                  <span className="text-muted">
                    {a.data.via === 'AI' ? ' (with the AI assistant)' : ` (automation: ${a.data.via})`}
                  </span>
                )}
                {showRecord && a.record && (
                  <>
                    {' on '}
                    <Link className="font-medium hover:underline" href={`/${a.record.type}s/${a.record.id}`}>
                      {a.record.name}
                    </Link>
                  </>
                )}
              </p>
              {detail && <p className="mt-0.5 line-clamp-3 break-words whitespace-pre-wrap text-muted">{detail}</p>}
              <time dateTime={a.occurredAt} title={dateTime(a.occurredAt)} className="text-xs text-muted">
                {relative(a.occurredAt)}
              </time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ActivityTab({ parent }: TabProps) {
  const [size, setSize] = useState(25);
  const { data, error, refetch } = useApi<Paged<Activity>>('/activities', { ...parent, pageSize: size });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows rows={5} />;
  if (!data.data.length)
    return <EmptyState title="Nothing has happened yet">Notes, calls, emails and changes appear here.</EmptyState>;
  return (
    <>
      <Timeline items={data.data} />
      {data.total > data.data.length && size < 100 && (
        <Button variant="ghost" className="mx-auto mb-4" onClick={() => setSize(Math.min(100, size + 25))}>
          Show older activity
        </Button>
      )}
    </>
  );
}

function EmailsTab({ parent, email }: TabProps) {
  const [composing, setComposing] = useState(false);
  const { organizationId: _organizationId, ...link } = parent;
  return (
    <>
      <Bar>
        <Button onClick={() => setComposing(true)}>
          <Plus /> New email
        </Button>
      </Bar>
      <Loaded<ThreadListItem>
        path="/emails/threads"
        query={{ ...link, pageSize: 50 }}
        empty={
          <EmptyState icon={<Mail />} title="No emails yet">
            Emails to and from this person appear here.
          </EmptyState>
        }
      >
        {(rows) => (
          <ul>
            {rows.map((t) => (
              <li key={t.id} className="border-b">
                <Link href={`/email/${t.id}`} className="block px-4 py-2.5 hover:bg-shell">
                  <span className="flex justify-between gap-3">
                    <span className={t.isRead ? 'truncate' : 'truncate font-semibold'}>
                      {t.subject || 'No subject'}
                    </span>
                    <span className="shrink-0 text-[13px] text-muted">{relative(t.lastMessageAt)}</span>
                  </span>
                  <span className="block truncate text-[13px] text-muted">{t.snippet}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {composing && <Composer draft={{ ...link, to: email ? [email] : [] }} onClose={() => setComposing(false)} />}
    </>
  );
}

function NotesTab({ parent }: TabProps) {
  const [body, setBody] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [editing, setEditing] = useState<Note | null>(null);
  const add = useAction(() => api('/notes', { method: 'POST', body: { ...parent, body, isPrivate } }), {
    success: 'Note added',
    onSuccess: () => {
      setBody('');
      setPrivate(false);
    },
  });
  const save = useAction(
    (n: Note) => api(`/notes/${n.id}`, { method: 'PATCH', body: { body: n.body, isPrivate: n.isPrivate } }),
    { success: 'Note saved', onSuccess: () => setEditing(null) },
  );
  const remove = useAction((id: string) => api(`/notes/${id}`, { method: 'DELETE' }), { success: 'Note deleted' });
  return (
    <>
      <form
        className="grid gap-2 border-b p-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Textarea
          aria-label="New note"
          placeholder="Write a note"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-muted">
            <Checkbox checked={isPrivate} onCheckedChange={(v) => setPrivate(v === true)} /> Only visible to me
          </label>
          <Button type="submit" variant="primary" disabled={!body.trim() || add.isPending}>
            Add note
          </Button>
        </div>
      </form>
      <Loaded<Note>
        path="/notes"
        query={{ ...parent }}
        empty={<EmptyState icon={<StickyNote />} title="No notes yet" />}
      >
        {(rows) => (
          <ul>
            {rows.map((n) => (
              <li key={n.id} className="border-b px-4 py-3">
                {n.title && <p className="font-medium">{n.title}</p>}
                <p className="break-words whitespace-pre-wrap">{n.body}</p>
                <div className="mt-1 flex items-center gap-2 text-[13px] text-muted">
                  {n.author?.name ?? 'System'}, {relative(n.createdAt)}
                  {n.isPrivate && (
                    <Badge>
                      <Lock className="size-3" /> Only you
                    </Badge>
                  )}
                  {n.canEdit && (
                    <span className="ml-auto flex">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(n)}>
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete note"
                        onClick={() => remove.mutate(n.id)}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {editing && (
        <Dialog
          open
          onOpenChange={() => setEditing(null)}
          title="Edit note"
          footer={
            <Button variant="primary" disabled={!editing.body.trim()} onClick={() => save.mutate(editing)}>
              Save note
            </Button>
          }
        >
          <Textarea
            aria-label="Note"
            className="min-h-40"
            value={editing.body}
            onChange={(e) => setEditing({ ...editing, body: e.target.value })}
          />
          <label className="mt-3 flex items-center gap-2">
            <Checkbox
              checked={editing.isPrivate}
              onCheckedChange={(v) => setEditing({ ...editing, isPrivate: v === true })}
            />{' '}
            Only visible to me
          </label>
        </Dialog>
      )}
    </>
  );
}

function TasksTab({ parent }: TabProps) {
  const [open, setOpen] = useState<Task | 'new' | null>(null);
  const link = { leadId: parent.leadId, dealId: parent.dealId };
  return (
    <>
      <Bar>
        <Button onClick={() => setOpen('new')}>
          <Plus /> New task
        </Button>
      </Bar>
      <Loaded<Task>
        path="/tasks"
        query={{ ...link, scope: 'team', pageSize: 100 }}
        empty={<EmptyState icon={<CheckSquare />} title="No tasks yet" />}
      >
        {(rows) => <TaskRows tasks={rows} onOpen={setOpen} />}
      </Loaded>
      {open && <TaskDrawer task={open === 'new' ? undefined : open} parent={link} onClose={() => setOpen(null)} />}
    </>
  );
}

const CALL_RESULTS = ['COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED'] as const;
function CallsTab({ parent, phone }: TabProps) {
  const [open, setOpen] = useState(false);
  const { leadId, dealId, contactId } = parent;
  const call = useAction(() => api('/calls/start', { method: 'POST', body: { leadId, dealId, contactId } }), {
    success: 'Calling. Your own phone rings first.',
  });
  return (
    <>
      <Bar>
        <div className="flex gap-2">
          {phone && (
            <Button disabled={call.isPending} onClick={() => call.mutate()}>
              <Phone /> Call
            </Button>
          )}
          <Button onClick={() => setOpen(true)}>
            <Plus /> Log a call
          </Button>
        </div>
      </Bar>
      <Loaded<Call>
        path="/calls"
        query={{ ...parent }}
        refetchInterval={15_000}
        empty={<EmptyState icon={<Phone />} title="No calls yet" />}
      >
        {(rows) => (
          <ul>
            {rows.map((c) => (
              <li key={c.id} className="flex gap-3 border-b px-4 py-3">
                {c.direction === 'INBOUND' ? (
                  <PhoneIncoming className="mt-0.5 size-4 text-muted" />
                ) : (
                  <PhoneOutgoing className="mt-0.5 size-4 text-muted" />
                )}
                <div className="min-w-0 flex-1">
                  <p>
                    {c.direction === 'INBOUND' ? 'Incoming call' : 'Outgoing call'}
                    {c.durationSec > 0 && `, ${duration(c.durationSec)}`}
                  </p>
                  {c.summary && <p className="break-words whitespace-pre-wrap text-muted">{c.summary}</p>}
                  <p className="text-[13px] text-muted">
                    {c.user?.name ?? 'System'}, {dateTime(c.startedAt)}
                  </p>
                  {c.recordingUrl && (
                    <audio
                      controls
                      preload="none"
                      src={c.recordingUrl}
                      aria-label="Recording"
                      className="mt-1 h-9 w-full max-w-sm"
                    />
                  )}
                </div>
                {c.provider === 'demo' && <Badge tone="amber">Demo</Badge>}
                <Badge tone={c.status === 'COMPLETED' ? 'green' : 'amber'}>{titleCase(c.status)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {open && <CallDialog parent={parent} phone={phone} onClose={() => setOpen(false)} />}
    </>
  );
}
function CallDialog({ parent, phone, onClose }: TabProps & { onClose: () => void }) {
  const [form, setForm] = useState(() => ({
    direction: 'OUTBOUND',
    status: 'COMPLETED',
    phoneNumber: phone ?? '',
    minutes: '',
    summary: '',
    startedAt: toLocalInput(new Date().toISOString()),
  }));
  const save = useAction(
    () => {
      const { minutes, startedAt, ...rest } = form;
      return api('/calls', {
        method: 'POST',
        body: {
          ...rest,
          leadId: parent.leadId,
          dealId: parent.dealId,
          durationSec: Math.round(Number(minutes || 0) * 60),
          startedAt: fromLocalInput(startedAt) ?? undefined,
        },
      });
    },
    { success: 'Call logged', onSuccess: onClose },
  );
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title="Log a call"
      footer={
        <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>
          Log call
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Direction">
          <Select {...bind('direction')}>
            <option value="OUTBOUND">I called them</option>
            <option value="INBOUND">They called me</option>
          </Select>
        </Field>
        <Field label="Result">
          <Select {...bind('status')}>
            {CALL_RESULTS.map((r) => (
              <option key={r} value={r}>
                {titleCase(r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="When">
          <Input type="datetime-local" {...bind('startedAt')} />
        </Field>
        <Field label="Length in minutes">
          <Input type="number" min="0" step="0.5" {...bind('minutes')} />
        </Field>
        <Field label="Phone number" className="sm:col-span-2">
          <Input type="tel" {...bind('phoneNumber')} />
        </Field>
        <Field label="Summary" className="sm:col-span-2">
          <Textarea {...bind('summary')} />
        </Field>
      </div>
    </Dialog>
  );
}

function CommentsTab({ parent }: TabProps) {
  const { users } = useLookups();
  const [body, setBody] = useState('');
  const query = /@([\p{L} ]{0,30})$/u.exec(body)?.[1]?.toLowerCase();
  const suggestions =
    query === undefined ? [] : users.filter((u) => u.name.toLowerCase().startsWith(query)).slice(0, 5);
  const add = useAction(
    () =>
      api('/comments', {
        method: 'POST',
        body: {
          leadId: parent.leadId,
          dealId: parent.dealId,
          body,
          mentionIds: users.filter((u) => body.includes(`@${u.name}`)).map((u) => u.id),
        },
      }),
    { success: 'Comment added', onSuccess: () => setBody('') },
  );
  const remove = useAction((id: string) => api(`/comments/${id}`, { method: 'DELETE' }), {
    success: 'Comment deleted',
  });
  return (
    <>
      <form
        className="grid gap-2 border-b p-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Textarea
          aria-label="New comment"
          placeholder="Comment for your team. Type @ to mention someone."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap gap-1" aria-live="polite">
            {suggestions.map((u) => (
              <Button key={u.id} size="sm" onClick={() => setBody(body.replace(/@[\p{L} ]{0,30}$/u, `@${u.name} `))}>
                @{u.name}
              </Button>
            ))}
          </div>
          <Button type="submit" variant="primary" disabled={!body.trim() || add.isPending}>
            Add comment
          </Button>
        </div>
      </form>
      <Loaded<Comment>
        path="/comments"
        query={{ ...parent }}
        empty={<EmptyState icon={<MessageSquare />} title="No comments yet" />}
      >
        {(rows) => (
          <ul>
            {rows.map((c) => (
              <li key={c.id} className="flex gap-3 border-b px-4 py-3">
                <Avatar name={c.author?.name ?? 'System'} />
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-medium">{c.author?.name ?? 'System'}</span>{' '}
                    <span className="text-[13px] text-muted">{relative(c.createdAt)}</span>
                  </p>
                  <p className="break-words whitespace-pre-wrap">{c.body}</p>
                </div>
                {c.canEdit && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete comment"
                    onClick={() => remove.mutate(c.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function FilesTab({ parent }: TabProps) {
  const can = useCan();
  const picker = useRef<HTMLInputElement>(null);
  const upload = useAction(
    (file: File) => {
      const data = new FormData();
      // Fields must come before the file so the server knows the record first.
      for (const [key, value] of Object.entries(parent)) if (value) data.set(key, value);
      data.set('file', file);
      return api('/attachments', { method: 'POST', body: data });
    },
    { success: 'File attached' },
  );
  const remove = useAction((id: string) => api(`/attachments/${id}`, { method: 'DELETE' }), {
    success: 'File deleted',
  });
  return (
    <>
      {can('records.write') && (
        <Bar>
          <Button disabled={upload.isPending} onClick={() => picker.current?.click()}>
            <FileUp /> {upload.isPending ? 'Attaching…' : 'Attach a file'}
          </Button>
        </Bar>
      )}
      <input
        ref={picker}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
          e.target.value = '';
        }}
      />
      <Loaded<Attachment>
        path="/attachments"
        query={{ ...parent }}
        empty={<EmptyState icon={<Paperclip />} title="No attachments yet" />}
      >
        {(rows) => (
          <ul>
            {rows.map((f) => (
              <li key={f.id} className="flex items-center gap-3 border-b px-4 py-2.5">
                <Paperclip className="size-4 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate">{f.fileName}</p>
                  <p className="text-[13px] text-muted">
                    {fileSize(f.sizeBytes)}, {f.uploadedBy?.name ?? 'System'}, {relative(f.createdAt)}
                  </p>
                </div>
                <Button asChild variant="ghost" size="icon-sm">
                  <a href={`/api/v1/attachments/${f.id}/download`} aria-label={`Download ${f.fileName}`} download>
                    <Download />
                  </a>
                </Button>
                {can('records.write') && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${f.fileName}`}
                    onClick={() => remove.mutate(f.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function ConversionsTab({ parent }: TabProps) {
  return (
    <Loaded<Conversion>
      path="/conversions"
      query={{ leadId: parent.leadId }}
      empty={
        <EmptyState icon={<Zap />} title="No conversions yet">
          A conversion is recorded when this lead first becomes qualified, and again when it is won.
        </EmptyState>
      }
    >
      {(rows) => (
        <ul>
          {rows.map((c) => (
            <li key={c.id} className="border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="font-medium">{MILESTONE_LABEL[c.milestone]}</span>
                <Badge tone={CONVERSION_TONE[c.status]}>{titleCase(c.status)}</Badge>
                {c.isDemo && <Badge tone="amber">Demo</Badge>}
                <span className="ml-auto">{c.value !== null && money(c.value, c.currency ?? 'USD')}</span>
              </div>
              <p className="text-[13px] text-muted">
                Reached {dateTime(c.occurredAt)}. {c.attemptCount} upload{' '}
                {c.attemptCount === 1 ? 'attempt' : 'attempts'}.
              </p>
              {c.error && <p className="text-[13px] text-danger">{c.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}
