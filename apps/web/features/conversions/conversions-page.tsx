'use client';
import type { Conversion, ConversionStatus, Paged } from '@pentacrm/contracts';
import { Badge, Button, Drawer, EmptyState, Section, Select, SkeletonRows } from '@pentacrm/ui';
import { Zap } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { Details } from '@/components/details';
import { SettingsHeading } from '@/features/settings/layout';
import { useAction, useApi, useCan } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api';
import { dateTime, money, titleCase } from '@/lib/format';
import { CONVERSION_TONE, MILESTONE_LABEL } from './labels';

const MEANING: Record<ConversionStatus, string> = {
  PENDING: 'Waiting to be sent.',
  PROCESSING: 'Being sent now.',
  SUBMITTED: 'Google accepted the upload and is still processing it. This is not confirmed yet.',
  SUCCEEDED: 'Google confirmed that it processed the conversion.',
  FAILED: 'Google rejected it, or it could not be sent.',
  REQUIRES_ATTENTION: 'Something must be fixed before it can be sent.',
};

export function ConversionsPage() {
  const state = useListState('');
  const status = useSearchParams().get('status') ?? '';
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error, refetch } = useApi<Paged<Conversion>>(
    '/conversions',
    { status, page: state.page },
    { refetchInterval: 15_000 },
  );
  return (
    <>
      <SettingsHeading
        title="Conversion uploads"
        intro="Qualified and won leads that are reported to Google Ads. Each milestone is counted once per lead."
        action={
          <Select
            aria-label="Status"
            className="w-auto"
            value={status}
            onChange={(e) => state.set({ status: e.target.value })}
          >
            <option value="">Any status</option>
            {Object.keys(MEANING).map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
        }
      />
      <Section>
        <DataTable
          label="Conversion uploads"
          rows={data?.data}
          error={error}
          onRetry={() => void refetch()}
          onRowClick={(c) => setOpenId(c.id)}
          empty={
            <EmptyState icon={<Zap />} title={status ? 'None with this status' : 'No conversions yet'}>
              They are recorded when a lead first becomes qualified or is won.
            </EmptyState>
          }
          columns={[
            { key: 'lead', label: 'Lead', cell: (c) => c.lead?.name ?? 'Deleted lead' },
            { key: 'milestone', label: 'Milestone', cell: (c) => MILESTONE_LABEL[c.milestone] },
            {
              key: 'status',
              label: 'Status',
              cell: (c) => (
                <span className="flex gap-1">
                  <Badge tone={CONVERSION_TONE[c.status]}>{titleCase(c.status)}</Badge>
                  {c.isDemo && <Badge tone="amber">Demo</Badge>}
                </span>
              ),
            },
            { key: 'value', label: 'Value', align: 'right', cell: (c) => money(c.value, c.currency ?? 'USD') },
            { key: 'occurredAt', label: 'Reached', cell: (c) => dateTime(c.occurredAt) },
            { key: 'attempts', label: 'Attempts', align: 'right', cell: (c) => c.attemptCount },
          ]}
          paging={data && { ...data, onPage: state.setPage }}
        />
      </Section>
      {openId && <ConversionDrawer id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function ConversionDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const can = useCan();
  const { data: c } = useApi<Conversion>(`/conversions/${id}`, undefined, { refetchInterval: 10_000 });
  const retry = useAction(() => api(`/conversions/${id}/retry`, { method: 'POST' }), {
    success: 'Queued to send again',
  });
  const retryable = c?.status === 'FAILED' || c?.status === 'REQUIRES_ATTENTION';
  return (
    <Drawer
      open
      onOpenChange={onClose}
      title="Conversion upload"
      description={c && MEANING[c.status]}
      footer={
        retryable &&
        can('conversions.retry') && (
          <Button variant="primary" disabled={retry.isPending} onClick={() => retry.mutate()}>
            Send again
          </Button>
        )
      }
    >
      {!c ? (
        <SkeletonRows />
      ) : (
        <div className="-mx-4 grid gap-2">
          <Details
            rows={[
              [
                'Lead',
                c.lead && (
                  <Link key="l" href={`/leads/${c.lead.id}`} className="text-accent hover:underline">
                    {c.lead.name}
                  </Link>
                ),
              ],
              ['Milestone', MILESTONE_LABEL[c.milestone]],
              [
                'Status',
                <Badge key="s" tone={CONVERSION_TONE[c.status]}>
                  {titleCase(c.status)}
                </Badge>,
              ],
              [
                'Problem',
                c.error && (
                  <span key="e" className="text-danger">
                    {c.error}
                  </span>
                ),
              ],
              ['Warnings', c.warnings.length > 0 && c.warnings.join('. ')],
              ['Value', money(c.value, c.currency ?? 'USD')],
              ['Transaction ID', c.transactionId],
              ['Conversion action', c.conversionActionId],
              ['Request ID', c.requestId],
              ['Reached', dateTime(c.occurredAt)],
              ['Last attempt', c.lastAttemptAt && dateTime(c.lastAttemptAt)],
              ['Next attempt', c.nextAttemptAt && dateTime(c.nextAttemptAt)],
              ['Next status check', c.nextStatusCheckAt && dateTime(c.nextStatusCheckAt)],
              ['Confirmed', c.processedAt && dateTime(c.processedAt)],
            ]}
          />
          <h3 className="px-4 font-semibold">History</h3>
          <ol className="px-4">
            {c.logs?.map((l) => (
              <li key={l.id} className="border-t py-2">
                <p className="flex justify-between gap-2">
                  {titleCase(l.kind)}: {titleCase(l.outcome)}{' '}
                  <span className="text-muted">{dateTime(l.createdAt)}</span>
                </p>
                {l.error && <p className="text-danger">{l.error}</p>}
              </li>
            ))}
            {!c.logs?.length && <li className="text-muted">Not sent yet.</li>}
          </ol>
        </div>
      )}
    </Drawer>
  );
}
