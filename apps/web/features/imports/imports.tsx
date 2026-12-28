'use client';
import {
  LEAD_FIELDS,
  type DuplicateMatch,
  type ImportJob,
  type ImportPreview,
  type LeadListItem,
  type Paged,
} from '@pentacrm/contracts';
import { Badge, Button, EmptyState, ErrorState, Field, Section, Select, SkeletonRows, StageBadge } from '@pentacrm/ui';
import { CopyCheck, FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Details } from '@/components/details';
import { PageHeader } from '@/components/page';
import { useCustomFields } from '@/features/crm/custom-fields';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { dateTime, money, number, relative } from '@/lib/format';

/** Lead fields a file column can fill. Stage, owner, source and campaign are matched by name. */
const TARGETS = [
  ...LEAD_FIELDS.filter((f) => !['tagId', 'createdAt', 'updatedAt'].includes(f.key)).map((f) => ({
    key: f.key,
    label: f.label,
  })),
  { key: 'jobTitle', label: 'Job title' },
  { key: 'description', label: 'Description' },
  { key: 'tags', label: 'Tags' },
  { key: 'gclid', label: 'Google click ID' },
];

export function ImportPage() {
  const picker = useRef<HTMLInputElement>(null);
  const custom = useCustomFields('LEAD');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [duplicateMode, setMode] = useState('skip');
  const [jobId, setJobId] = useState<string | null>(null);
  const upload = useAction(
    (file: File) => {
      const data = new FormData();
      data.set('file', file);
      return api<ImportPreview>('/imports/preview', { method: 'POST', body: data });
    },
    {
      onSuccess: (p) => {
        setPreview(p);
        setMapping(p.suggestedMapping);
      },
    },
  );
  const start = useAction(
    () =>
      api<ImportJob>('/imports', {
        method: 'POST',
        body: {
          attachmentKey: preview?.attachmentKey,
          fileName: preview?.fileName,
          mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
          duplicateMode,
        },
      }),
    { onSuccess: (job) => setJobId(job.id) },
  );
  const targets = [...TARGETS, ...custom.map((f) => ({ key: `cf_${f.key}`, label: f.label }))];
  const hasName = Object.values(mapping).includes('fullName');
  return (
    <>
      <PageHeader title="Import leads" />
      <div className="grid max-w-5xl gap-4 p-4 md:px-6">
        {jobId ? (
          <Progress id={jobId} />
        ) : !preview ? (
          <Section>
            <EmptyState
              icon={<FileUp />}
              title="Choose a CSV or Excel file"
              action={
                <Button variant="primary" disabled={upload.isPending} onClick={() => picker.current?.click()}>
                  {upload.isPending ? 'Reading the file…' : 'Choose file'}
                </Button>
              }
            >
              The first row must hold the column names. You choose what each column means before anything is saved.
            </EmptyState>
            <input
              ref={picker}
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = '';
              }}
            />
          </Section>
        ) : (
          <>
            <Section
              title={`${preview.fileName}, ${number(preview.totalRows)} rows`}
              action={
                <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
                  Choose another file
                </Button>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b text-[13px] text-muted">
                      <th className="px-4 py-2 font-medium">Column in the file</th>
                      <th className="px-4 py-2 font-medium">Goes into</th>
                      <th className="px-4 py-2 font-medium">First values</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.columns.map((c) => (
                      <tr key={c} className="border-b last:border-b-0">
                        <td className="px-4 py-2 font-medium">{c}</td>
                        <td className="px-4 py-2">
                          <Select
                            aria-label={`Field for ${c}`}
                            className="w-48"
                            value={mapping[c] ?? ''}
                            onChange={(e) => setMapping({ ...mapping, [c]: e.target.value })}
                          >
                            <option value="">Do not import</option>
                            {targets.map((t) => (
                              <option
                                key={t.key}
                                value={t.key}
                                disabled={Object.entries(mapping).some(([k, v]) => v === t.key && k !== c)}
                              >
                                {t.label}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="max-w-72 truncate px-4 py-2 text-muted">
                          {preview.rows
                            .slice(0, 3)
                            .map((r) => r[c])
                            .filter(Boolean)
                            .join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
            <Field label="When a lead with the same email or phone exists" className="max-w-md">
              <Select value={duplicateMode} onChange={(e) => setMode(e.target.value)}>
                <option value="skip">Skip the row</option>
                <option value="update">Fill in blanks on the existing lead</option>
                <option value="create">Add it anyway and mark it for review</option>
              </Select>
            </Field>
            <div className="flex items-center gap-3">
              <Button variant="primary" disabled={!hasName || start.isPending} onClick={() => start.mutate()}>
                Import {number(preview.totalRows)} rows
              </Button>
              {!hasName && <span className="text-warn">Choose which column holds the name.</span>}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Progress({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  const { data: j } = useApi<ImportJob>(`/imports/${id}`, undefined, { refetchInterval: done ? undefined : 1500 });
  const finished = j?.status === 'COMPLETED' || j?.status === 'FAILED';
  if (finished && !done) setDone(true);
  if (!j) return <SkeletonRows rows={3} />;
  const processed = j.createdRows + j.updatedRows + j.skippedRows + j.failedRows;
  return (
    <Section
      title={
        j.status === 'COMPLETED'
          ? 'Import finished'
          : j.status === 'FAILED'
            ? 'Import stopped'
            : `Importing ${j.fileName}`
      }
    >
      <div className="p-4">
        <progress
          aria-label="Import progress"
          className="w-full accent-accent"
          value={processed}
          max={j.totalRows || 1}
        />
      </div>
      <Details
        rows={[
          ['Added', number(j.createdRows)],
          ['Updated', number(j.updatedRows)],
          ['Skipped', number(j.skippedRows)],
          ['Not imported', number(j.failedRows)],
        ]}
      />
      {j.errors.length > 0 && (
        <ul className="max-h-60 overflow-y-auto border-t px-4 py-2 text-[13px]">
          {j.errors.map((e, i) => (
            <li key={i}>
              Row {e.row}: {e.message}
            </li>
          ))}
        </ul>
      )}
      {finished && (
        <div className="border-t p-4">
          <Button asChild variant="primary">
            <Link href="/leads">Open leads</Link>
          </Button>
        </div>
      )}
    </Section>
  );
}

export function DuplicatesPage() {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useApi<Paged<DuplicateMatch>>('/duplicates', { page, pageSize: 10 });
  const resolve = useAction(
    ({ id, action }: { id: string; action: 'keep_separate' | 'update_existing' }) =>
      api(`/duplicates/${id}/resolve`, { method: 'POST', body: { action } }),
    { success: 'Saved' },
  );
  return (
    <>
      <PageHeader title="Possible duplicates" />
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows />
      ) : data.data.length === 0 ? (
        <EmptyState icon={<CopyCheck />} title="Nothing to review">
          New leads that share an email or phone with an older one are listed here. They are never merged on their own.
        </EmptyState>
      ) : (
        <div className="grid max-w-5xl gap-4 p-4 md:px-6">
          {data.data.map((m) => (
            <Section
              key={m.id}
              title={
                <span className="flex items-center gap-2">
                  Found {relative(m.createdAt)}
                  {m.reasons.map((r) => (
                    <Badge key={r} tone="amber">
                      Same {r}
                    </Badge>
                  ))}
                </span>
              }
            >
              <div className="grid sm:grid-cols-2 sm:divide-x">
                <Side title="Older lead" lead={m.existing} />
                <Side title="Newer lead" lead={m.lead} />
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t p-3">
                <Button
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate({ id: m.id, action: 'keep_separate' })}
                >
                  Different people
                </Button>
                <Button
                  variant="primary"
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate({ id: m.id, action: 'update_existing' })}
                >
                  Same person, keep the older lead
                </Button>
                <span className="text-[13px] text-muted">
                  Fills blanks on the older lead and archives the newer one.
                </span>
              </div>
            </Section>
          ))}
          {data.total > data.pageSize && (
            <div className="flex justify-center gap-2">
              <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
const Side = ({ title, lead: l }: { title: string; lead: LeadListItem }) => (
  <div>
    <p className="px-4 pt-3 text-[13px] text-muted">{title}</p>
    <Link href={`/leads/${l.id}`} className="px-4 font-medium text-accent hover:underline">
      {l.fullName}
    </Link>
    <Details
      rows={[
        ['Email', l.email],
        ['Phone', l.phone],
        ['Company', l.company],
        ['Stage', <StageBadge key="s" stage={l.stage} />],
        ['Assigned to', l.owner?.name],
        ['Source', l.source?.name],
        ['Value', money(l.dealValue, l.currency)],
        ['Enquired', dateTime(l.enquiredAt)],
      ]}
    />
  </div>
);
