'use client';
import type { AiProposal, AiRecord, ChatEvent, confirmResult } from '@pentacrm/contracts';
import { Button, Drawer, Textarea } from '@pentacrm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Check, Square, SquarePen } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { useAction } from '@/hooks/use-api';
import { api, apiLines } from '@/lib/api';
import { Answer } from './answer';
import { Problem } from './problem';
import { problemOf, useAi } from './use-ai';

interface Turn {
  question: string;
  answer: string;
  step?: string;
  proposals?: AiProposal[];
  problem?: { title: string; message: string };
  isStopped?: boolean;
}
const EXAMPLES = [
  'Who should I call first today?',
  'Which of my leads have had no contact for a week?',
  'How many leads came from each source this month?',
];

/** The record on the screen, so that "this lead" is understood. */
function recordOn(pathname: string): AiRecord | undefined {
  const [, type, id] = /^\/(lead|deal|contact|organization)s\/([0-9a-f-]{36})$/.exec(pathname) ?? [];
  return type && id ? { type: type as AiRecord['type'], id } : undefined;
}

/** Stays in place while closed, so a chat is still there when someone comes back from a record. */
export function Assistant({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const client = useQueryClient();
  const pathname = usePathname();
  const { isOn, alert } = useAi();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const chatId = useRef<string>(undefined);
  const running = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  const [isBusy, setBusy] = useState(false);

  // Following a link to a record closes the panel.
  useEffect(() => onOpenChange(false), [pathname, onOpenChange]);
  useEffect(() => {
    // Not returned: newer browsers answer with a promise, which React would call as a clean-up.
    void end.current?.scrollIntoView({ block: 'end' });
  }, [turns, open]);
  useEffect(() => () => running.current?.abort(), []);

  const change = (part: (turn: Turn) => Partial<Turn>) =>
    setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, ...part(t) } : t)));

  async function ask(text: string) {
    const stop = new AbortController();
    running.current = stop;
    setBusy(true);
    setQuestion('');
    setTurns((all) => [...all, { question: text, answer: '' }]);
    let isEnded = false;
    try {
      const body = { chatId: chatId.current, question: text, page: recordOn(pathname) };
      for await (const event of apiLines<ChatEvent>('/ai/chat', { method: 'POST', body, signal: stop.signal })) {
        if (stop.signal.aborted) break;
        if (event.type === 'start') chatId.current = event.chatId;
        else if (event.type === 'step') change(() => ({ step: event.label }));
        else if (event.type === 'text') change((t) => ({ step: undefined, answer: t.answer + event.text }));
        else if (event.type === 'reset') change(() => ({ answer: '' }));
        else {
          isEnded = true;
          if (event.type === 'answer') change(() => ({ answer: event.text, proposals: event.proposals }));
          else change(() => ({ answer: '', problem: { title: event.title, message: event.message } }));
        }
      }
      if (!isEnded && !stop.signal.aborted)
        change(() => ({ problem: { title: 'The answer stopped', message: 'The connection was lost. Ask again.' } }));
    } catch (error) {
      if (!stop.signal.aborted) change(() => ({ answer: '', problem: problemOf(error) }));
    } finally {
      if (stop.signal.aborted) change(() => ({ isStopped: true }));
      change(() => ({ step: undefined }));
      if (running.current === stop) setBusy(false);
      void client.invalidateQueries({ queryKey: ['/ai/status'] });
    }
  }
  const startAgain = () => {
    running.current?.abort();
    running.current = null;
    chatId.current = undefined;
    setBusy(false);
    setTurns([]);
  };

  if (!isOn) return null;
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Ask the assistant"
      description="It sees only what you may see. It can be wrong, so check what matters."
      footer={
        <form
          className="flex w-full items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!isBusy && question.trim()) void ask(question.trim());
          }}
        >
          {turns.length > 0 && (
            <Button variant="ghost" size="icon" aria-label="New chat" onClick={startAgain}>
              <SquarePen />
            </Button>
          )}
          <Textarea
            autoFocus
            aria-label="Your question"
            placeholder="Ask about your leads, deals and results"
            className="max-h-40 min-h-9 flex-1"
            rows={Math.min(5, question.split('\n').length)}
            maxLength={4000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {isBusy ? (
            <Button size="icon" aria-label="Stop" onClick={() => running.current?.abort()}>
              <Square />
            </Button>
          ) : (
            <Button type="submit" variant="primary" size="icon" aria-label="Ask" disabled={!question.trim()}>
              <ArrowUp />
            </Button>
          )}
        </form>
      }
    >
      <div className="grid gap-4">
        {alert && !last?.problem && <Problem alert={alert} className="rounded-md" />}
        {turns.length === 0 && (
          <div className="grid justify-items-start gap-2">
            <p className="text-muted">
              Ask in your own words, or ask it to add a task or note, change a field, assign a lead or move a stage.
              Nothing changes until you confirm.
            </p>
            {EXAMPLES.map((text) => (
              <Button key={text} className="h-auto py-1.5 text-left whitespace-normal" onClick={() => void ask(text)}>
                {text}
              </Button>
            ))}
          </div>
        )}
        {turns.map((turn, i) => {
          const isRunning = isBusy && i === turns.length - 1;
          return (
            <div key={i} className="grid gap-3">
              <p className="ml-8 justify-self-end rounded-lg bg-select-soft px-3 py-2 break-words whitespace-pre-wrap">
                {turn.question}
              </p>
              {turn.answer && <Answer text={turn.answer} />}
              {isRunning && (turn.step || !turn.answer) && (
                <p className="animate-pulse text-muted motion-reduce:animate-none">{turn.step ?? 'Thinking'}…</p>
              )}
              {turn.isStopped && <p className="text-muted">Stopped.</p>}
              {turn.problem && <Problem alert={{ level: 'error', ...turn.problem }} className="rounded-md" />}
              {turn.proposals?.map((p) => (
                <Proposal key={p.token} proposal={p} />
              ))}
            </div>
          );
        })}
        {/* Read out once an answer is complete, not word by word. */}
        <p role="status" className="sr-only">
          {isBusy ? 'The assistant is working' : last?.answer ? 'The answer is ready' : ''}
        </p>
        <div ref={end} />
      </div>
    </Drawer>
  );
}

type Result = z.infer<typeof confirmResult>;
/** A change that waits for a person. */
function Proposal({ proposal: p }: { proposal: AiProposal }) {
  const [state, setState] = useState<Result | 'cancelled' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useAction(() => api<Result>('/ai/confirm', { method: 'POST', body: { token: p.token } }), {
    onSuccess: setState,
    onError: (error) => {
      setProblem(error.message);
      return true;
    },
  });
  return (
    <section aria-label={p.title} className="rounded-lg border">
      <h3 className="border-b px-3 py-2 font-medium">{p.title}</h3>
      <dl className="grid gap-1.5 px-3 py-2">
        {p.lines.map((line) => (
          <div key={line.label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted">{line.label}</dt>
            <dd className="break-words whitespace-pre-wrap">
              {line.from && (
                <>
                  <del className="text-muted">{line.from}</del>{' '}
                </>
              )}
              {line.to}
            </dd>
          </div>
        ))}
      </dl>
      {p.warning && !state && <p className="bg-warn-soft px-3 py-2 text-warn">{p.warning}</p>}
      {problem && (
        <p role="alert" className="bg-danger-soft px-3 py-2 text-danger">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-2 border-t px-3 py-2">
        {state === 'cancelled' ? (
          <p className="text-muted">Cancelled. Nothing was changed.</p>
        ) : state ? (
          <p role="status" className="flex items-center gap-1.5">
            <Check className="size-4 text-green-ink" /> {state.message}
            {state.record && state.record.type !== 'task' && (
              <Link href={`/${state.record.type}s/${state.record.id}`} className="link">
                Open
              </Link>
            )}
          </p>
        ) : (
          <>
            <Button variant="primary" size="sm" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
              {confirm.isPending ? 'Working…' : 'Confirm'}
            </Button>
            <Button size="sm" disabled={confirm.isPending} onClick={() => setState('cancelled')}>
              Cancel
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
