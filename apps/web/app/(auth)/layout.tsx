import { Suspense, type ReactNode } from 'react';
import { Logo } from '@/components/logo';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-shell p-4">
      <div className="w-full max-w-sm">
        <p className="mb-5 flex items-center gap-2 text-base font-semibold">
          <Logo className="size-6" /> PentaCRM
        </p>
        <div className="rounded-lg border bg-canvas p-6">
          <Suspense>{children}</Suspense>
        </div>
      </div>
    </main>
  );
}
