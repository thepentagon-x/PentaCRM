import { Logo } from './logo';

/** Shown while the CRM starts. It appears after a moment, so a quick start does not flash. */
export const Preloader = () => (
  <div role="status" className="preloader grid h-dvh place-content-center justify-items-center gap-5">
    <Logo className="h-28" />
    <p className="text-muted">Opening your workspace…</p>
  </div>
);
