import type { Metadata } from 'next';
import { BrandLink } from '@/components/brand-link';
import { Logo } from '@/components/logo';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="on-brand grid min-h-dvh place-content-center justify-items-center overflow-hidden px-6 py-12 text-center">
      <div aria-hidden className="meet apart relative w-[min(26rem,54vw)]">
        <Logo className="w-full" />
        <span className="absolute inset-0 grid place-items-center text-[clamp(2.5rem,11vw,4.75rem)] font-semibold tracking-tight">
          404
        </span>
      </div>
      <h1 className="mt-10 text-2xl font-semibold tracking-tight sm:text-3xl">This page isn’t here</h1>
      <p className="mt-3 max-w-md text-base text-white/75">
        The link may be old, or the address may have a typing mistake. Your records are safe.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-2">
        <BrandLink href="/dashboard">Go to the dashboard</BrandLink>
        <BrandLink href="/" quiet>
          Home page
        </BrandLink>
      </div>
    </main>
  );
}
