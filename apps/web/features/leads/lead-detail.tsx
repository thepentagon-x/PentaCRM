'use client';
import type { ConvertLeadInput, Deal, Lead, Touch } from '@pentacrm/contracts';
import {
  Badge,
  Button,
  Confirm,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ErrorState,
  Field,
  Input,
  Section,
  Select,
  SkeletonRows,
  StageRail,
  asTone,
  toast,
} from '@pentacrm/ui';
import { Archive, ArchiveRestore, Handshake, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Details, RecordLayout } from '@/components/details';
import { PageHeader } from '@/components/page';
import { showCustomValue, useCustomFields } from '@/features/crm/custom-fields';
import { RecordAi } from '@/features/ai/record-ai';
import { RecordTabs } from '@/features/records/tabs';
import { useAction, useApi, useCan, useLookups } from '@/hooks/use-api';
import { api, type ApiError } from '@/lib/api';
import { date, dateTime, money, relative, titleCase } from '@/lib/format';
import { FollowUp, Person } from './columns';
import { LeadFormDrawer } from './lead-form';
import { LostReasonDialog } from './leads-page';

export function LeadDetail({ id }: { id: string }) {
  const router = useRouter();
  const can = useCan();
  const { leadStages } = useLookups();
  const customFields = useCustomFields('LEAD');
  const { data: lead, error, refetch } = useApi<Lead>(`/leads/${id}`);
  const [dialog, setDialog] = useState<'edit' | 'convert' | 'delete' | null>(null);
  const [lostStage, setLostStage] = useState<string | null>(null);
  const move = useAction(
    (body: { stageId: string; lostReason?: string }) =>
      api(`/leads/${id}/stage`, { method: 'POST', body: { ...body, version: lead?.version } }),
    {
      success: 'Stage updated',
      onError: (e: ApiError) => {
        toast.error(e.message);
        if (e.details?.missingFields) setDialog('edit');
        return true;
      },
    },
  );
  const archive = useAction(() => api(`/leads/${id}/${lead?.archivedAt ? 'restore' : 'archive'}`, { method: 'POST' }), {
    success: lead?.archivedAt ? 'Lead restored' : 'Lead archived',
  });
  const remove = useAction(() => api(`/leads/${id}`, { method: 'DELETE' }), {
    success: 'Lead deleted',
    onSuccess: () => router.replace('/leads'),
  });

  if (error && !lead) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!lead) return <SkeletonRows rows={10} />;
  const editable = can('records.write') && !lead.archivedAt;
  const latest = lead.touches.find((t) => t.kind === 'LAST') ?? lead.touches[0];
  const first = lead.touches.find((t) => t.kind === 'FIRST');

  return (
    <>
      <PageHeader
        title={lead.fullName}
        meta={
          <>
            <span className="text-muted">L-{String(lead.number).padStart(4, '0')}</span>
            {lead.archivedAt && <Badge tone="amber">Archived</Badge>}
          </>
        }
      >
        <StageRail stages={leadStages} current={lead.stage} className="hidden w-32 sm:inline-flex" />
        <Select
          aria-label="Stage"
          className="w-auto font-medium"
          disabled={!editable || move.isPending}
          value={lead.stage.id}
          onChange={(e) => {
            const stage = leadStages.find((s) => s.id === e.target.value);
            if (stage?.category === 'LOST' && !lead.lostReason) setLostStage(stage.id);
            else move.mutate({ stageId: e.target.value });
          }}
        >
          {/* A disabled stage may still hold older leads. */}
          {!leadStages.some((s) => s.id === lead.stage.id) && <option value={lead.stage.id}>{lead.stage.name}</option>}
          {leadStages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {editable && (
          <>
            <Button onClick={() => setDialog('edit')}>
              <Pencil /> Edit
            </Button>
            {lead.deals.length === 0 && (
              <Button
                variant="primary"
                tip="Start a sale from this lead. The lead stays."
                onClick={() => setDialog('convert')}
              >
                <Handshake /> Create deal
              </Button>
            )}
          </>
        )}
        {(can('records.archive') || can('records.delete')) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" aria-label="More actions for this lead">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {can('records.archive') && (
                <DropdownMenuItem onSelect={() => archive.mutate()}>
                  {lead.archivedAt ? <ArchiveRestore /> : <Archive />}{' '}
                  {lead.archivedAt ? 'Restore lead' : 'Archive lead'}
                </DropdownMenuItem>
              )}
              {can('records.delete') && (
                <DropdownMenuItem danger onSelect={() => setDialog('delete')}>
                  <Trash2 /> Delete lead
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>
      {lead.pendingDuplicates > 0 && (
        <p className="border-b bg-warn-soft px-4 py-2 text-warn md:px-6">
          This may be the same person as another lead.{' '}
          <Link href="/leads/duplicates" className="font-medium underline">
            Review duplicates
          </Link>
        </p>
      )}
      <RecordLayout
        side={
          <>
            <RecordAi record={lead} type="lead" lead={lead} />
            <Section title="Details">
              <Details
                rows={[
                  ['Assigned to', <Person key="o" name={lead.owner?.name} />],
                  [
                    'Last update',
                    lead.lastChange ? (
                      <span key="u" title={dateTime(lead.lastChange.at)}>
                        {lead.lastChange.by.name}, {relative(lead.lastChange.at)}
                        {lead.lastChange.via && (
                          <span className="block text-[13px] text-muted">
                            {lead.lastChange.via === 'AI'
                              ? 'With the AI assistant'
                              : `By the automation ${lead.lastChange.via}`}
                          </span>
                        )}
                      </span>
                    ) : (
                      'Nobody yet'
                    ),
                  ],
                  ['Deal value', money(lead.dealValue, lead.currency)],
                  ['Follow-up', <FollowUp key="f" at={lead.followUpAt} />],
                  ['Expected close', date(lead.expectedCloseDate)],
                  [
                    'Email',
                    lead.email && (
                      <a key="e" href={`mailto:${lead.email}`} className="link">
                        {lead.email}
                      </a>
                    ),
                  ],
                  [
                    'Phone',
                    lead.phone && (
                      <a key="p" href={`tel:${lead.phone}`} className="link">
                        {lead.phone}
                      </a>
                    ),
                  ],
                  [
                    'Company',
                    lead.organization ? (
                      <Link key="c" href={`/organizations/${lead.organization.id}`} className="link">
                        {lead.organization.name}
                      </Link>
                    ) : (
                      lead.company
                    ),
                  ],
                  ['Job title', lead.jobTitle],
                  ...(lead.contact
                    ? [
                        [
                          'Contact',
                          <Link key="n" href={`/contacts/${lead.contact.id}`} className="link">
                            {lead.contact.name}
                          </Link>,
                        ] as [string, React.ReactNode],
                      ]
                    : []),
                  ...lead.deals.map((d): [string, React.ReactNode] => [
                    'Deal',
                    <Link key={d.id} href={`/deals/${d.id}`} className="link">
                      {d.name}
                    </Link>,
                  ]),
                  ...(lead.lostReason ? [['Lost reason', lead.lostReason] as [string, string]] : []),
                  [
                    'Tags',
                    lead.tags.length > 0 && (
                      <span key="t" className="flex flex-wrap gap-1">
                        {lead.tags.map((t) => (
                          <Badge key={t.id} tone={asTone(t.color)}>
                            {t.name}
                          </Badge>
                        ))}
                      </span>
                    ),
                  ],
                  ...customFields.map((f): [string, React.ReactNode] => [
                    f.label,
                    showCustomValue(f, lead.customFields[f.key]),
                  ]),
                ].map(([label, value]) => [label as string, value === false ? null : (value as React.ReactNode)])}
              />
              {lead.description && (
                <p className="border-t px-4 py-3 break-words whitespace-pre-wrap">{lead.description}</p>
              )}
            </Section>
            <Section
              title="Where they came from"
              hint="The source, campaign and visits to your website that led to this enquiry."
            >
              <Details
                rows={[
                  ['Source', lead.source?.name],
                  ['Platform', lead.adPlatform && titleCase(lead.adPlatform)],
                  ['Campaign', lead.campaign?.name],
                  ['Ad group', lead.adGroup],
                  ['Enquired', dateTime(lead.enquiredAt)],
                ]}
              />
              {latest && (
                <TouchDetails title={first && first.id !== latest.id ? 'Latest visit' : 'Visit'} touch={latest} />
              )}
              {first && latest && first.id !== latest.id && <TouchDetails title="First visit" touch={first} />}
            </Section>
          </>
        }
      >
        <RecordTabs
          tabs={['activity', 'emails', 'messages', 'notes', 'tasks', 'calls', 'comments', 'files', 'conversions']}
          parent={{ leadId: id }}
          email={lead.email}
          phone={lead.phone}
        />
      </RecordLayout>
      <LeadFormDrawer open={dialog === 'edit'} onOpenChange={(o) => setDialog(o ? 'edit' : null)} lead={lead} />
      {dialog === 'convert' && <ConvertDialog lead={lead} onClose={() => setDialog(null)} />}
      <LostReasonDialog
        open={!!lostStage}
        onClose={() => setLostStage(null)}
        onSave={(lostReason) => lostStage && move.mutate({ stageId: lostStage, lostReason })}
      />
      <Confirm
        open={dialog === 'delete'}
        onOpenChange={(o) => setDialog(o ? 'delete' : null)}
        title={`Delete ${lead.fullName}?`}
        description="The lead and its notes, tasks and history are removed for good. Archive it instead to keep them."
        action="Delete lead"
        danger
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function TouchDetails({ title, touch: t }: { title: string; touch: Touch }) {
  const rows = (
    [
      ['Google click', t.gclid ?? t.gbraid ?? t.wbraid],
      ['UTM source', t.utmSource],
      ['UTM medium', t.utmMedium],
      ['UTM campaign', t.utmCampaign],
      ['UTM term', t.utmTerm],
      ['UTM content', t.utmContent],
      ['Landing page', t.landingPageUrl],
      ['Referrer', t.referrerUrl],
    ] as [string, string | null][]
  ).filter(([, value]) => value);
  if (rows.length === 0) return null;
  return (
    <details className="border-t">
      <summary className="px-4 py-2.5 font-medium">
        {title} <span className="font-normal text-muted">{dateTime(t.occurredAt)}</span>
      </summary>
      <Details rows={rows} />
    </details>
  );
}

function ConvertDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const router = useRouter();
  const { dealStages } = useLookups();
  const [form, setForm] = useState<ConvertLeadInput>({
    dealName: lead.company ? `${lead.company}: ${lead.fullName}` : lead.fullName,
    value: lead.dealValue,
    currency: lead.currency,
    expectedCloseDate: lead.expectedCloseDate,
  });
  const convert = useAction(() => api<Deal>(`/leads/${lead.id}/convert`, { method: 'POST', body: form }), {
    success: 'Deal created',
    onSuccess: (deal) => router.push(`/deals/${deal.id}`),
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title="Create a deal from this lead"
      description="The lead stays as it is. Its history and attribution also show on the deal."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!form.dealName.trim() || convert.isPending}
            onClick={() => convert.mutate()}
          >
            Create deal
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Deal name" required className="sm:col-span-2">
          <Input value={form.dealName} onChange={(e) => setForm({ ...form, dealName: e.target.value })} />
        </Field>
        <Field label={`Value (${form.currency})`}>
          <Input
            type="number"
            min="0"
            step="0.01"
            value={form.value ?? ''}
            onChange={(e) => setForm({ ...form, value: e.target.value === '' ? null : e.target.valueAsNumber })}
          />
        </Field>
        <Field label="Expected close">
          <Input
            type="date"
            value={form.expectedCloseDate ?? ''}
            onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value || null })}
          />
        </Field>
        <Field label="Stage" className="sm:col-span-2">
          <Select
            value={form.stageId ?? ''}
            onChange={(e) => setForm({ ...form, stageId: e.target.value || undefined })}
          >
            <option value="">First stage</option>
            {dealStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-muted sm:col-span-2">
          {lead.contact ? `Uses the contact ${lead.contact.name}` : `Finds or adds ${lead.fullName} in contacts`}
          {lead.organization
            ? ` and ${lead.organization.name}.`
            : lead.company
              ? `, and ${lead.company} in organizations.`
              : '.'}
        </p>
      </div>
    </Dialog>
  );
}
