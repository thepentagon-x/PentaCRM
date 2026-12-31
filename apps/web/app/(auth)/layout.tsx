import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { Logo } from '@/components/logo';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-shell p-4">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-5 flex w-fit items-center gap-2.5 text-base font-semibold">
          <Logo className="h-10" outline={12} /> PentaCRM
        </Link>
        <div className="rounded-lg border bg-canvas p-6">
          <Suspense>{children}</Suspense>
        </div>
      </div>
    </main>
  );
}
