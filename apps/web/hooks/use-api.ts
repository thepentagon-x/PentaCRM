'use client';
import type { Lookups, Me } from '@pentacrm/contracts';
import type { Permission } from '@pentacrm/domain/permissions';
import { toast } from '@pentacrm/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError, type Query } from '@/lib/api';

export function useApi<T>(
  path: string | null,
  query?: Query,
  options: { refetchInterval?: number; staleTime?: number } = {},
) {
  return useQuery<T, ApiError>({
    queryKey: [path, query],
    queryFn: ({ signal }) => api<T>(path as string, { query, signal }),
    enabled: path !== null,
    placeholderData: keepPreviousData,
    ...options,
  });
}

interface ActionOptions<T> {
  success?: string | ((result: T) => string);
  onSuccess?: (result: T) => void;
  /** Return true when the error has been shown, for example on a form field. */
  onError?: (error: ApiError) => boolean | void;
}

/** A change to the server. Afterwards everything on screen is refetched, so no list can be left stale. */
export function useAction<I = void, T = unknown>(run: (input: I) => Promise<T>, options: ActionOptions<T> = {}) {
  const client = useQueryClient();
  return useMutation<T, ApiError, I>({
    mutationFn: run,
    onSuccess: (result) => {
      void client.invalidateQueries();
      if (options.success)
        toast.success(typeof options.success === 'function' ? options.success(result) : options.success);
      options.onSuccess?.(result);
    },
    onError: (error) => {
      if (!options.onError?.(error)) toast.error(error.message);
    },
  });
}

export const useMe = () => useApi<Me>('/auth/me', undefined, { staleTime: 60_000 });
export function useCan() {
  const { data } = useMe();
  return (permission: Permission) => data?.permissions.includes(permission) ?? false;
}

const EMPTY: Lookups = {
  users: [],
  leadStages: [],
  dealStages: [],
  sources: [],
  campaigns: [],
  tags: [],
  organizations: [],
  customFields: [],
};
export const useLookups = () => useApi<Lookups>('/lookups', undefined, { staleTime: 60_000 }).data ?? EMPTY;
