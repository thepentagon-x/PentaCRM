import { Suspense, type ReactNode } from 'react';
import { Preloader } from '@/components/preloader';
import { Shell } from '@/components/shell';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Preloader />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
