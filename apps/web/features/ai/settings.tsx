'use client';
import type { AiSettings } from '@pentacrm/contracts';
import { Button, ErrorState, Field, Input, Section, SkeletonRows, Switch, cn, toast } from '@pentacrm/ui';
import { useState } from 'react';
import { fieldErrors } from '@/features/settings/general';
import { SettingsHeading } from '@/features/settings/layout';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { money, number } from '@/lib/format';
import { Problem } from './problem';
import { useAskAi } from './use-ai';

/** One question costs a fraction of a cent, so two decimals would often say nothing. */
const dollars = (value: number) => (value > 0 && value < 0.01 ? 'under $0.01' : money(value, 'USD'));

export function AiSettingsPage() {
  const { data, error, refetch } = useApi<AiSettings>('/ai/settings');
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data) return <SkeletonRows />;
  return (
    <>
      <SettingsHeading
        title="AI assistant"
        intro="Claude Haiku 5.5 by Anthropic answers questions, writes drafts and summaries, and prepares changes for a person to confirm."
      />
      <div className="grid max-w-2xl gap-4">
        <Connection settings={data} />
        <Options settings={data} />
        <Usage settings={data} />
      </div>
    </>
  );
}

function Connection({ settings: s }: { settings: AiSettings }) {
  const check = useAskAi(
    () => api('/ai/check', { method: 'POST' }),
    () => toast.success('Claude answers. The key and the account work.'),
    true,
  );
  return (
    <Section title="Connection">
      {s.alert && <Problem alert={s.alert} className="px-4 py-3" />}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="min-w-0 flex-1 basis-60 text-muted">
          {s.hasKey
            ? 'The server has a Claude API key. For safety it is never shown here. Checking asks Claude one tiny question.'
            : 'There is no Claude API key on the server yet, so nobody sees any AI buttons.'}
        </p>
        {s.hasKey && (
          <Button disabled={check.isPending || !s.isEnabled} onClick={() => check.mutate()}>
            {check.isPending ? 'Checking…' : 'Check connection'}
          </Button>
        )}
      </div>
    </Section>
  );
}

function Options({ settings: s }: { settings: AiSettings }) {
  const save = useAction((body: Partial<AiSettings>) => api<AiSettings>('/ai/settings', { method: 'PATCH', body }), {
    success: 'Saved',
  });
  const [limit, setLimit] = useState(String(s.monthlyLimit));
  const option = (key: 'isEnabled' | 'readsMessages' | 'sortsNewLeads', title: string, text: string) => (
    <label className="flex items-start gap-3">
      <Switch checked={s[key]} disabled={save.isPending} onCheckedChange={(value) => save.mutate({ [key]: value })} />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="text-muted">{text}</span>
      </span>
    </label>
  );
  return (
    <Section title="What it may do">
      <div className="grid gap-4 p-4">
        {option('isEnabled', 'Use the AI assistant', 'Turn this off to hide every AI button and stop all requests.')}
        {option(
          'readsMessages',
          'Read emails and WhatsApp messages',
          'Needed for good drafts and summaries. The text of a conversation is sent to Anthropic when someone uses the AI on that customer.',
        )}
        {option(
          'sortsNewLeads',
          'Label new leads by itself',
          'Each new enquiry is labeled hot, normal, low or spam. Nothing is moved, hidden or deleted.',
        )}
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ monthlyLimit: Number(limit) });
          }}
        >
          <Field
            label="Monthly limit in US dollars"
            error={fieldErrors(save.error).monthlyLimit}
            hint="For everyone together. The AI stops at the limit, and admins are told at 80%."
            className="max-w-sm"
          >
            <Input
              required
              type="number"
              min="0"
              max="100000"
              step="0.01"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </Field>
          <Button type="submit" disabled={save.isPending || Number(limit) === s.monthlyLimit} className="mt-6">
            Save limit
          </Button>
        </form>
      </div>
    </Section>
  );
}

function Usage({ settings: s }: { settings: AiSettings }) {
  const share = s.monthlyLimit > 0 ? Math.min(1, s.spent / s.monthlyLimit) : 1;
  return (
    <Section title="Used this month" hint="Calculated from Anthropic's prices. The bill from Anthropic is what counts.">
      <div className="grid gap-4 p-4">
        <div className="grid gap-1.5">
          <p>
            <span className="font-semibold">{dollars(s.spent)}</span>{' '}
            <span className="text-muted">of {money(s.monthlyLimit, 'USD')}</span>
          </p>
          <div
            role="meter"
            aria-label="Used of the monthly limit"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
            className="h-1.5 overflow-hidden rounded-full bg-hover"
          >
            <div
              className={cn('h-full rounded-full', share >= 1 ? 'bg-danger' : share >= 0.8 ? 'bg-warn' : 'bg-mark')}
              style={{ width: `${share * 100}%` }}
            />
          </div>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <Rows title="By use" rows={s.byFeature} />
          <Rows title="By person" rows={s.byPerson} />
        </div>
      </div>
    </Section>
  );
}

const Rows = ({ title, rows }: { title: string; rows: AiSettings['byFeature'] }) => (
  <table className="w-full self-start">
    <thead>
      <tr className="border-b text-left text-[13px] text-muted">
        <th className="py-1 font-medium">{title}</th>
        <th className="py-1 pl-3 text-right font-medium">Requests</th>
        <th className="py-1 pl-3 text-right font-medium">Cost</th>
      </tr>
    </thead>
    <tbody>
      {rows.length === 0 && (
        <tr>
          <td colSpan={3} className="py-1.5 text-muted">
            Nothing yet
          </td>
        </tr>
      )}
      {rows.map((r) => (
        <tr key={r.name}>
          <td className="py-1.5">{r.name}</td>
          <td className="py-1.5 pl-3 text-right tabular-nums">{number(r.requests)}</td>
          <td className="py-1.5 pl-3 text-right whitespace-nowrap tabular-nums">{dollars(r.cost)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);
