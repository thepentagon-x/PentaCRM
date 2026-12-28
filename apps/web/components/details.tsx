import type { ReactNode } from 'react';

export const Details = ({ rows }: { rows: [label: string, value: ReactNode][] }) => (
  <dl className="grid gap-2.5 px-4 py-3">
    {rows.map(([label, value]) => (
      <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-muted">{label}</dt>
        <dd className="min-w-0 break-words">
          {value === null || value === undefined || value === '' ? <span className="text-muted">–</span> : value}
        </dd>
      </div>
    ))}
  </dl>
);

/** Two columns on wide screens; details first, then history, on narrow ones. */
export const RecordLayout = ({ side, children }: { side: ReactNode; children: ReactNode }) => (
  <div className="grid gap-4 p-4 md:px-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
    <div className="grid content-start gap-4">{side}</div>
    <div className="flex min-h-[60vh] min-w-0 rounded-lg border">{children}</div>
  </div>
);
