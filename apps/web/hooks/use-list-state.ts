'use client';
import type { FilterGroup, ViewConfig } from '@pentacrm/contracts';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

const NO_FILTER: FilterGroup = { match: 'all', conditions: [] };

/** List settings live in the URL, so a filtered list can be bookmarked, shared and returned to. */
export function useListState(defaultSort: string) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const set = useCallback(
    (changes: Record<string, string | null>, keepPage = false) => {
      const next = new URLSearchParams(params);
      if (!keepPage) next.delete('page');
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      router.replace(`${pathname}?${next}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const rawFilter = params.get('filter');
  const filter = useMemo<FilterGroup>(() => {
    try {
      return rawFilter ? (JSON.parse(rawFilter) as FilterGroup) : NO_FILTER;
    } catch {
      return NO_FILTER;
    }
  }, [rawFilter]);
  const columns = params.get('columns')?.split(',');
  const search = params.get('search') ?? '';
  const sort = params.get('sort') ?? defaultSort;
  const groupBy = params.get('group') ?? '';

  return {
    search,
    sort,
    filter,
    columns,
    groupBy,
    layout: params.get('layout') ?? 'list',
    archived: params.get('archived') === 'true',
    page: Number(params.get('page') ?? 1),
    viewId: params.get('view'),
    set,
    setPage: (page: number) => set({ page: String(page) }, true),
    setFilter: (value: FilterGroup) => set({ filter: value.conditions.length ? JSON.stringify(value) : null }),
    setColumns: (value: string[]) => set({ columns: value.join(',') }, true),
    query: {
      search,
      sort,
      filter: filter.conditions.length ? JSON.stringify(filter) : undefined,
      archived: params.get('archived') === 'true' || undefined,
      page: Number(params.get('page') ?? 1),
    },
    config: { filter, sort, columns, search, groupBy } satisfies ViewConfig,
    applyView: (view: { id: string; layout: string; config: ViewConfig } | null) =>
      router.replace(
        `${pathname}?${new URLSearchParams(
          view
            ? Object.entries({
                view: view.id,
                layout: view.layout,
                search: view.config.search ?? '',
                sort: view.config.sort ?? '',
                group: view.config.groupBy ?? '',
                columns: view.config.columns?.join(',') ?? '',
                filter: view.config.filter?.conditions.length ? JSON.stringify(view.config.filter) : '',
              }).filter(([, v]) => v)
            : [],
        )}`,
      ),
  };
}
export type ListState = ReturnType<typeof useListState>;
