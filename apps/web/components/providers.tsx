'use client';
import { Toaster } from '@pentacrm/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5_000,
            // A refused or missing record will not appear on a second try.
            retry: (count, error) =>
              count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster
        position="bottom-right"
        closeButton
        style={
          {
            '--normal-bg': 'var(--color-raised)',
            '--normal-border': 'var(--color-line)',
            '--normal-text': 'var(--color-ink)',
          } as CSSProperties
        }
      />
    </QueryClientProvider>
  );
}
