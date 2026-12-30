'use client';
import type { DetailSuggestion, Lead } from '@pentacrm/contracts';
import { Button, Section, SkeletonRows } from '@pentacrm/ui';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { useAction, useCan } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { Answer } from './answer';
import { AiLabelBadge } from './label';
import { useAi, useAskAi } from './use-ai';

/** What the AI can tell about a lead or deal. Nothing runs before a button is pressed. */
export function RecordAi({
  record: { id, archivedAt },
  type,
  lead,
}: {
  record: { id: string; archivedAt: string | null };
  type: 'lead' | 'deal';
  lead?: Lead;
}) {
  const can = useCan();
  const { isOn } = useAi();
  const [summary, setSummary] = useState<string | null>(null);
  const [found, setFound] = useState<DetailSuggestion[] | null>(null);
  const summarise = useAskAi(
    () => api<{ text: string }>('/ai/summary', { method: 'POST', body: { type, id } }),
    (result) => setSummary(result.text),
  );
  const find = useAskAi(
    () => api<{ suggestions: DetailSuggestion[] }>(`/ai/leads/${id}/details`, { method: 'POST' }),
    (result) => setFound(result.suggestions),
  );
  const sort = useAskAi(() => api(`/ai/leads/${id}/sort`, { method: 'POST' }), undefined, true);
  const accept = useAction(
    (s: DetailSuggestion) =>
      api(`/leads/${id}`, {
        method: 'PATCH',
        body: {
          version: lead?.version,
          ...(s.isCustom ? { customFields: { [s.field]: s.value } } : { [s.field]: s.value }),
        },
      }).then(() => s),
    { success: (s) => `${s.label} saved`, onSuccess: (s) => setFound((all) => all?.filter((x) => x !== s) ?? null) },
  );
  if (!isOn) return lead?.aiLabel ? <SavedLabel lead={lead} /> : null;
  const isEditable = !!lead && !archivedAt && can('records.write');
  return (
    <Section title="AI assistant" hint="The AI can be wrong. Check what matters against the record itself.">
      {lead?.aiLabel && <LabelLine lead={lead} />}
      {summarise.isPending ? (
        <SkeletonRows rows={3} />
      ) : (
        summary && (
          <div className="px-4 pt-3" role="status">
            <Answer text={summary} />
          </div>
        )
      )}
      {found && (
        <div className="grid gap-2 px-4 pt-3" role="status">
          <h3 className="text-[13px] font-medium">Details they mentioned</h3>
          {found.length === 0 && <p className="text-muted">Nothing new for the empty fields.</p>}
          {found.map((s) => (
            <div key={s.field} className="flex items-start gap-2 rounded-md bg-hover px-3 py-2">
              <div className="min-w-0 flex-1 break-words">
                <p>
                  <span className="text-muted">{s.label}:</span>{' '}
                  <span className="font-medium">{s.value === true ? 'Yes' : s.value === false ? 'No' : s.value}</span>
                </p>
                <p className="text-[13px] text-muted">“{s.quote}”</p>
              </div>
              <Button
                size="icon-sm"
                aria-label={`Save ${s.label}`}
                disabled={accept.isPending}
                onClick={() => accept.mutate(s)}
              >
                <Check />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Ignore ${s.label}`}
                onClick={() => setFound(found.filter((x) => x !== s))}
              >
                <X />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2 p-4">
        <Button size="sm" disabled={summarise.isPending} onClick={() => summarise.mutate()}>
          {summarise.isPending ? 'Reading…' : summary ? 'Summarise again' : 'Summarise'}
        </Button>
        {isEditable && (
          <>
            <Button
              size="sm"
              tip="Labels the enquiry as hot, normal, low or spam. Nothing is moved or hidden."
              disabled={sort.isPending}
              onClick={() => sort.mutate()}
            >
              {sort.isPending ? 'Judging…' : lead.aiLabel ? 'Judge again' : 'Judge enquiry'}
            </Button>
            <Button
              size="sm"
              tip="Looks in their messages for values of empty fields. You decide what is saved."
              disabled={find.isPending}
              onClick={() => find.mutate()}
            >
              {find.isPending ? 'Looking…' : 'Find details'}
            </Button>
          </>
        )}
      </div>
    </Section>
  );
}

const LabelLine = ({ lead }: { lead: Lead }) => (
  <p className="flex flex-wrap items-center gap-2 px-4 pt-3">
    <AiLabelBadge label={lead.aiLabel} /> <span className="text-muted">{lead.aiReason}</span>
  </p>
);
const SavedLabel = ({ lead }: { lead: Lead }) => (
  <Section title="AI label">
    <div className="pb-3">
      <LabelLine lead={lead} />
    </div>
  </Section>
);
