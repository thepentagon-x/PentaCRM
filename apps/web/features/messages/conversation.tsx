'use client';
import type { MessageHistory, MessageTemplate } from '@pentacrm/contracts';
import { Button, EmptyState, ErrorState, Field, Input, Select, SkeletonRows, Textarea, cn } from '@pentacrm/ui';
import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { DraftWithAi } from '@/features/ai/draft';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { dateTime, titleCase } from '@/lib/format';

export function ConversationView({ leadId, phone }: { leadId: string; phone: string | null }) {
  const [wantsTemplate, setWantsTemplate] = useState(false);
  const { data, error, refetch } = useApi<MessageHistory>('/messages', { leadId }, { refetchInterval: 15_000 });
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows />;
  const needsTemplate = !data.mayWriteFreely;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {data.state === 'DEMO' && (
        <p className="border-b bg-amber-soft px-4 py-2 text-[13px] text-amber-ink">
          Demo: messages you send here are simulated and reach nobody.
        </p>
      )}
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
              m.direction === 'OUTBOUND' ? 'self-end bg-select-soft' : 'self-start bg-hover',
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
      {!phone ? (
        <p className="border-t p-3 text-muted">Add a phone number to this lead to write to them.</p>
      ) : data.state === 'OFF' ? (
        <p className="border-t p-3 text-muted">WhatsApp is not connected. An admin can set it up in Integrations.</p>
      ) : needsTemplate || wantsTemplate ? (
        <TemplateForm
          leadId={leadId}
          intro={needsTemplate ? 'WhatsApp allows free text only within 24 hours of their last message.' : undefined}
          onCancel={needsTemplate ? undefined : () => setWantsTemplate(false)}
          onSent={() => setWantsTemplate(false)}
        />
      ) : (
        <TextForm leadId={leadId} onTemplate={() => setWantsTemplate(true)} />
      )}
    </div>
  );
}

function TextForm({ leadId, onTemplate }: { leadId: string; onTemplate: () => void }) {
  const [body, setBody] = useState('');
  const send = useAction(() => api('/messages', { method: 'POST', body: { leadId, body } }), {
    onSuccess: () => setBody(''),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <Textarea
        aria-label="Message"
        placeholder="Write a message"
        className="min-h-9 flex-1 basis-40"
        rows={Math.min(8, Math.max(1, Math.ceil(body.length / 60), body.split('\n').length))}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <Button onClick={onTemplate}>Template</Button>
      <Button type="submit" variant="primary" disabled={!body.trim() || send.isPending}>
        Send
      </Button>
      <div className="w-full empty:hidden">
        <DraftWithAi target={{ channel: 'whatsapp', leadId }} text={body} onText={setBody} />
      </div>
    </form>
  );
}

const idOf = (t: MessageTemplate) => `${t.name}:${t.language}`;
function TemplateForm({
  leadId,
  intro,
  onCancel,
  onSent,
}: {
  leadId: string;
  intro?: string;
  onCancel?: () => void;
  onSent: () => void;
}) {
  const { data, error } = useApi<{ data: MessageTemplate[] }>('/messages/templates', undefined, {
    staleTime: 300_000,
  });
  const [chosen, setChosen] = useState('');
  const [values, setValues] = useState<string[]>([]);
  const template = data?.data.find((t) => idOf(t) === chosen);
  const send = useAction(
    () =>
      api('/messages', {
        method: 'POST',
        body: { leadId, template: { name: template?.name, language: template?.language, values } },
      }),
    {
      onSuccess: () => {
        setChosen('');
        setValues([]);
        onSent();
      },
    },
  );
  return (
    <form
      className="grid gap-3 border-t p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      {intro && <p className="text-[13px] text-muted">{intro}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error.message}
        </p>
      )}
      <Field label="Template">
        <Select
          value={chosen}
          onChange={(e) => {
            const next = data?.data.find((t) => idOf(t) === e.target.value);
            setChosen(e.target.value);
            setValues(next?.variables.map(() => '') ?? []);
          }}
        >
          <option value="">{data?.data.length === 0 ? 'No approved templates' : 'Choose…'}</option>
          {data?.data.map((t) => (
            <option key={idOf(t)} value={idOf(t)}>
              {titleCase(t.name)} ({t.language})
            </option>
          ))}
        </Select>
      </Field>
      {template && <p className="break-words whitespace-pre-wrap text-muted">{template.body}</p>}
      {template?.variables.map((name, i) => (
        <Field key={name} label={`Text for {{${name}}}`} required>
          <Input
            required
            value={values[i] ?? ''}
            onChange={(e) => setValues(values.map((v, n) => (n === i ? e.target.value : v)))}
          />
        </Field>
      ))}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!template || send.isPending}>
          Send template
        </Button>
        {onCancel && <Button onClick={onCancel}>Write freely instead</Button>}
      </div>
    </form>
  );
}
