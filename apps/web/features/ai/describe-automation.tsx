'use client';
import type { DescribedAutomation } from '@pentacrm/contracts';
import { Button, Field, Section, Textarea } from '@pentacrm/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useAi, useAskAi } from './use-ai';

/** Fills in the editor from a description. It is saved and switched on by a person. */
export function DescribeAutomation({
  result,
  onResult,
}: {
  result: DescribedAutomation | null;
  onResult: (result: DescribedAutomation) => void;
}) {
  const { isOn } = useAi();
  const [description, setDescription] = useState('');
  const make = useAskAi(
    () => api<DescribedAutomation>('/ai/automation', { method: 'POST', body: { description } }),
    onResult,
  );
  if (!isOn) return null;
  return (
    <Section title="Describe it" hint="The AI fills in the form below. Check it, save it and turn it on yourself.">
      <form
        className="grid gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          make.mutate();
        }}
      >
        <Field label="What should happen, and when?">
          <Textarea
            required
            minLength={5}
            maxLength={2000}
            placeholder="When a lead comes from Google Ads, give it to Tom and add a task to call within 2 hours"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Button type="submit" className="justify-self-start" disabled={make.isPending}>
          {make.isPending ? 'Filling in…' : 'Fill in the form'}
        </Button>
        {result && (
          <div role="status" className="grid gap-2">
            <p>
              {result.explanation}
              {result.automation && ' It is filled in below and switched off. Check it before you save.'}
            </p>
            <Points title="Please answer in your description" list={result.questions} />
            <Points title="Not possible here" list={result.notPossible} />
          </div>
        )}
      </form>
    </Section>
  );
}

const Points = ({ title, list }: { title: string; list: string[] }) =>
  list.length > 0 && (
    <div className="rounded-md bg-warn-soft px-3 py-2 text-warn">
      <p className="font-medium">{title}</p>
      <ul className="list-disc pl-5">
        {list.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </div>
  );
