'use client';
import type { AiStatus } from '@pentacrm/contracts';
import { toast } from '@pentacrm/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/hooks/use-api';
import { ApiError } from '@/lib/api';

export const OPEN_ASSISTANT = 'pentacrm:open-assistant';
const OFF: AiStatus = { isOn: false, alert: null };

/** Whether to show AI buttons, and a problem people should know about. */
export const useAi = () => useApi<AiStatus>('/ai/status', undefined, { refetchInterval: 60_000 }).data ?? OFF;

/** What went wrong in two parts, as the server explains it. */
export function problemOf(error: unknown): { title: string; message: string } {
  const details = error instanceof ApiError ? error.details : undefined;
  if (typeof details?.title === 'string' && typeof details.message === 'string')
    return { title: details.title, message: details.message };
  return {
    title: 'The AI did not answer',
    message: error instanceof ApiError ? error.message : 'Something went wrong. Try again.',
  };
}

/** Asks the AI for something. Says what is wrong and what to do when Claude cannot answer. */
export function useAskAi<I = void, T = unknown>(
  run: (input: I) => Promise<T>,
  onSuccess?: (result: T) => void,
  /** Whether the answer is saved, so that everything on screen has to be fetched again. */
  isSaved = false,
) {
  const client = useQueryClient();
  return useMutation<T, Error, I>({
    mutationFn: run,
    onSuccess,
    onError: (error) => {
      const { title, message } = problemOf(error);
      toast.error(title, { description: message, duration: 10_000 });
    },
    // An answer or a refusal may also have changed the warning at the top of the page.
    onSettled: () => void client.invalidateQueries(isSaved ? {} : { queryKey: ['/ai/status'] }),
  });
}
