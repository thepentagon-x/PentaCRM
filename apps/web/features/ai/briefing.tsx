'use client';
import type { Briefing } from '@pentacrm/contracts';
import { Button, Section, Skeleton } from '@pentacrm/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { Answer } from './answer';
import { Problem } from './problem';
import { problemOf, useAi, useAskAi } from './use-ai';

const KEY = ['ai-briefing'];
const ask = (isRefresh: boolean) => api<Briefing>('/ai/briefing', { method: 'POST', body: { isRefresh } });

/** The plan for today. The server makes it once a day for each person, when the dashboard is first opened. */
export function BriefingCard() {
  const client = useQueryClient();
  const { isOn } = useAi();
  const { data, error } = useQuery({
    queryKey: KEY,
    queryFn: () => ask(false),
    enabled: isOn,
    staleTime: 15 * 60_000,
    // Every try costs money, and the reason is on the card.
    retry: false,
  });
  const again = useAskAi(
    () => ask(true),
    (result) => client.setQueryData(KEY, result),
  );
  if (!isOn) return null;
  return (
    <Section
      title="Your day"
      hint="Made by the AI from your follow-ups, tasks, leads and deals. It can be wrong, so check what matters."
      action={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Make a new plan"
          disabled={again.isPending || (!data && !error)}
          onClick={() => again.mutate()}
        >
          <RefreshCw className={again.isPending ? 'animate-spin motion-reduce:animate-none' : undefined} />
        </Button>
      }
    >
      {data ? (
        <Answer text={data.text} className="max-w-[80ch] p-4" />
      ) : error ? (
        <Problem alert={{ level: 'warning', ...problemOf(error) }} />
      ) : (
        <div role="status" aria-label="Making your plan" className="grid gap-2 p-4">
          {/* About as high as a plan, so the figures below hardly move when it arrives. */}
          {['w-3/4', 'w-1/2', 'w-2/3', 'w-1/2', 'w-3/5'].map((width, i) => (
            <Skeleton key={i} className={`h-4 ${width}`} />
          ))}
        </div>
      )}
    </Section>
  );
}
