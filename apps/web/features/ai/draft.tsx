'use client';
import type { draftInput } from '@pentacrm/contracts';
import { Button, Field, Input, Popover, PopoverContent, PopoverTrigger, toast } from '@pentacrm/ui';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { useCan } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { useAi, useAskAi } from './use-ai';

type Target = Omit<z.input<typeof draftInput>, 'goal'>;

/** Puts a draft in the message box. The person reads it, changes it and presses Send: nothing is sent from here. */
export function DraftWithAi({
  target,
  text,
  onText,
}: {
  target: Target;
  text: string;
  onText: (text: string) => void;
}) {
  const can = useCan();
  const { isOn } = useAi();
  const [isOpen, setOpen] = useState(false);
  const [goal, setGoal] = useState('');
  const [isDrafted, setDrafted] = useState(false);
  const draft = useAskAi(
    () => api<{ text: string }>('/ai/draft', { method: 'POST', body: { ...target, goal } }),
    (result) => {
      const before = text;
      onText(result.text);
      setDrafted(true);
      setOpen(false);
      if (before.trim())
        toast('The draft replaced your text', { action: { label: 'Undo', onClick: () => onText(before) } });
    },
  );
  const hasReader = target.threadId || target.leadId || target.dealId || target.contactId;
  if (!isOn || !hasReader || !can('records.write')) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Popover open={isOpen} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" tip="Writes a draft for you to check, change and send yourself">
            <Sparkles /> Draft with AI
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              // The form around the message box must not hear this one.
              e.stopPropagation();
              draft.mutate();
            }}
          >
            <Field label="What should it say?" hint="Leave it empty to answer their last message.">
              <Input
                maxLength={1000}
                placeholder="Offer a call on Tuesday"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" disabled={draft.isPending}>
              {draft.isPending ? 'Writing…' : 'Write draft'}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      {isDrafted && text.trim() !== '' && (
        <p role="status" className="text-[13px] text-muted">
          Read the draft and change it as you like. It is sent only when you press Send.
          {text.includes('[add:') && <strong className="text-warn"> Fill in the parts in [brackets] first.</strong>}
        </p>
      )}
    </div>
  );
}
