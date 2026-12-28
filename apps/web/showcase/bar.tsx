'use client';
import { Confirm, toast } from '@pentacrm/ui';
import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Saves what a download link of the API points to. The pages keep their normal links. */
async function save(url: URL) {
  const { download, failure } = await import('./server');
  try {
    const { name, blob } = download(url);
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    if (url.searchParams.get('format') === 'xlsx') toast('The showcase saves CSV files. Excel opens them too.');
  } catch (error) {
    toast.error(failure(error)?.message ?? 'Something went wrong. Try again.');
  }
}

/** Always in sight, so that nobody takes the sample data for real or types in anything real. */
export function ShowcaseBar() {
  const [isAsking, setAsking] = useState(false);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!link?.pathname.startsWith('/api/v1/')) return;
      event.preventDefault();
      void save(new URL(link.href));
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  const startOver = async () => {
    (await import('./store')).startOver();
    window.location.assign('/dashboard');
  };
  return (
    <aside
      aria-label="About this showcase"
      className="sticky top-0 z-30 flex h-9 items-center justify-center gap-3 border-b bg-amber-soft px-3 text-[13px] text-amber-ink"
    >
      {/* The bar takes room from screens that fill the window. */}
      <style>{'.h-dvh{height:calc(100dvh - 2.25rem)}'}</style>
      <p className="min-w-0 truncate">
        <strong className="font-semibold">Showcase with sample data.</strong>
        <span className="hidden md:inline"> Your changes stay in this browser, and nothing is really sent.</span>
      </p>
      <button
        type="button"
        className="flex shrink-0 items-center gap-1 rounded-sm font-medium underline underline-offset-2"
        onClick={() => setAsking(true)}
      >
        <RotateCcw aria-hidden className="size-3.5" /> Start over
      </button>
      <Confirm
        open={isAsking}
        onOpenChange={setAsking}
        title="Start over with the sample data?"
        description="Everything you added or changed in this showcase is removed from this browser."
        action="Start over"
        onConfirm={() => void startOver()}
      />
    </aside>
  );
}
