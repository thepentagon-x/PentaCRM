'use client';
import type { Attachment, ComposeInput } from '@pentacrm/contracts';
import { Button, Dialog, Field, Input, Textarea } from '@pentacrm/ui';
import { Paperclip, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { DraftWithAi } from '@/features/ai/draft';
import { useAction } from '@/hooks/use-api';
import { api, type ApiError } from '@/lib/api';
import { fileSize } from '@/lib/format';

export type ComposeDraft = Partial<Omit<ComposeInput, 'send' | 'attachmentIds'>> & { attachments?: Attachment[] };
const list = (value: string) => value.split(/[,;\s]+/).filter(Boolean);

/** Render only while open. */
export function Composer({
  draft,
  onClose,
  title = 'New email',
}: {
  draft: ComposeDraft;
  onClose: () => void;
  title?: string;
}) {
  const [to, setTo] = useState(draft.to?.join(', ') ?? '');
  const [cc, setCc] = useState(draft.cc?.join(', ') ?? '');
  const [bcc, setBcc] = useState(draft.bcc?.join(', ') ?? '');
  const [showCopies, setShowCopies] = useState(!!(draft.cc?.length || draft.bcc?.length));
  const [subject, setSubject] = useState(draft.subject ?? '');
  const [body, setBody] = useState(draft.body ?? '');
  const [files, setFiles] = useState<Attachment[]>(draft.attachments ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const picker = useRef<HTMLInputElement>(null);

  const submit = useAction(
    (send: boolean) => {
      const { attachments: _attachments, ...link } = draft;
      return api('/emails', {
        method: 'POST',
        body: {
          ...link,
          to: list(to),
          cc: list(cc),
          bcc: list(bcc),
          subject,
          body,
          attachmentIds: files.map((f) => f.id),
          send,
        } satisfies ComposeInput,
      }).then(() => send);
    },
    {
      success: (sent) => (sent ? 'Email queued to send' : 'Draft saved'),
      onSuccess: onClose,
      onError: (e: ApiError) => {
        const fields = e.details?.fields as Record<string, string> | undefined;
        if (fields) setErrors(fields);
        return !!fields;
      },
    },
  );
  const upload = useAction(
    (file: File) => {
      const data = new FormData();
      data.set('file', file);
      return api<Attachment>('/attachments', { method: 'POST', body: data });
    },
    { onSuccess: (a) => setFiles((current) => [...current, a]) },
  );
  const errorFor = (name: string) =>
    Object.entries(errors).find(([key]) => key === name || key.startsWith(`${name}.`))?.[1];

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      className="max-w-2xl"
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto"
            disabled={upload.isPending}
            onClick={() => picker.current?.click()}
          >
            <Paperclip /> {upload.isPending ? 'Attaching…' : 'Attach a file'}
          </Button>
          <Button disabled={submit.isPending} onClick={() => submit.mutate(false)}>
            Save draft
          </Button>
          <Button variant="primary" disabled={submit.isPending || upload.isPending} onClick={() => submit.mutate(true)}>
            Send email
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Field label="To" error={errorFor('to')}>
          <Input autoFocus={!to} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {showCopies ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cc" error={errorFor('cc')}>
              <Input value={cc} onChange={(e) => setCc(e.target.value)} />
            </Field>
            <Field label="Bcc" error={errorFor('bcc')}>
              <Input value={bcc} onChange={(e) => setBcc(e.target.value)} />
            </Field>
          </div>
        ) : (
          <button
            type="button"
            className="justify-self-start text-[13px] text-muted hover:text-ink"
            onClick={() => setShowCopies(true)}
          >
            Add Cc or Bcc
          </button>
        )}
        <Field label="Subject" error={errorFor('subject')}>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Message" error={errorFor('body')}>
          <Textarea autoFocus={!!to} className="min-h-52" value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <DraftWithAi
          target={{
            channel: 'email',
            threadId: draft.threadId,
            leadId: draft.leadId,
            dealId: draft.dealId,
            contactId: draft.contactId,
          }}
          text={body}
          onText={setBody}
        />
        {files.map((f) => (
          <div key={f.id} className="flex items-center gap-2 text-[13px]">
            <Paperclip className="size-3.5 text-muted" />
            <span className="truncate">{f.fileName}</span>
            <span className="text-muted">{fileSize(f.sizeBytes)}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${f.fileName}`}
              onClick={() => setFiles(files.filter((x) => x.id !== f.id))}
            >
              <X />
            </Button>
          </div>
        ))}
      </div>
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
    </Dialog>
  );
}
