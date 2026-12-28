'use client';
import {
  createLeadInput,
  type CreateLeadInput,
  type DuplicateCandidate,
  type Lead,
  type UpdateLeadInput,
} from '@pentacrm/contracts';
import { Badge, Button, Drawer, Field, Input, Select, Textarea } from '@pentacrm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch, type FieldPath } from 'react-hook-form';
import { CustomFieldInputs, type CustomValues } from '@/features/crm/custom-fields';
import { useAction, useCan, useLookups, useMe } from '@/hooks/use-api';
import { api, type ApiError } from '@/lib/api';
import { fromLocalInput, relative, toLocalInput } from '@/lib/format';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead?: Lead;
  stageId?: string;
}
const blank = (v: string) => (v === '' ? null : v);

export function LeadFormDrawer(props: Props) {
  // Mounted only while open, so each opening starts from current values.
  return props.open ? <LeadForm {...props} /> : null;
}

function LeadForm({ onOpenChange, lead, stageId }: Props) {
  const router = useRouter();
  const can = useCan();
  const { data: me } = useMe();
  const lookups = useLookups();
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [custom, setCustom] = useState<CustomValues>(lead?.customFields ?? {});
  const [tags, setTags] = useState(lead?.tags.map((t) => t.name).join(', ') ?? '');
  const form = useForm<CreateLeadInput>({
    resolver: zodResolver(createLeadInput) as never,
    defaultValues: {
      fullName: lead?.fullName ?? '',
      email: lead?.email ?? '',
      phone: lead?.phone ?? '',
      company: lead?.company ?? '',
      jobTitle: lead?.jobTitle ?? '',
      sourceId: lead?.source?.id ?? null,
      campaignId: lead?.campaign?.id ?? null,
      adGroup: lead?.adGroup ?? '',
      ownerId: lead ? (lead.owner?.id ?? null) : (me?.id ?? null),
      dealValue: lead?.dealValue ?? null,
      currency: lead?.currency ?? me?.workspace.defaultCurrency,
      expectedCloseDate: lead?.expectedCloseDate ?? null,
      followUpAt: lead?.followUpAt ?? null,
      description: lead?.description ?? '',
      adUserDataConsent: lead?.adUserDataConsent ?? 'UNSPECIFIED',
      adPersonalizationConsent: lead?.adPersonalizationConsent ?? 'UNSPECIFIED',
    },
  });
  const { register, formState, setValue, setError } = form;
  const [followUpAt, currency] = useWatch({ control: form.control, name: ['followUpAt', 'currency'] });
  const error = (name: FieldPath<CreateLeadInput>) =>
    formState.errors[name as keyof typeof formState.errors]?.message as string | undefined;

  const save = useAction(
    (input: CreateLeadInput) => {
      const { ownerId, ...rest } = input;
      const body = {
        ...rest,
        ...(can('records.assign') ? { ownerId } : {}),
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        customFields: custom,
      };
      return lead
        ? api<Lead>(`/leads/${lead.id}`, {
            method: 'PATCH',
            body: { ...body, version: lead.version } satisfies UpdateLeadInput,
          })
        : api<Lead>('/leads', { method: 'POST', body: { ...body, ...(stageId ? { stageId } : {}) } });
    },
    {
      success: lead ? 'Lead saved' : 'Lead added',
      onSuccess: (saved) => {
        onOpenChange(false);
        if (!lead) router.push(`/leads/${saved.id}`);
      },
      onError: (e: ApiError) => {
        if (e.code === 'DUPLICATE') {
          setDuplicates((e.details?.candidates ?? []) as DuplicateCandidate[]);
          return true;
        }
        const fields = e.details?.fields as Record<string, string> | undefined;
        for (const [name, message] of Object.entries(fields ?? {}))
          setError(name as FieldPath<CreateLeadInput>, { message });
      },
    },
  );
  const submit = (allowDuplicate: boolean) =>
    form.handleSubmit((values) => save.mutate({ ...values, allowDuplicate }))();
  const nullable = { setValueAs: (v: string | null) => (v === null ? null : blank(v)) };

  return (
    <Drawer
      open
      onOpenChange={onOpenChange}
      title={lead ? 'Edit lead' : 'New lead'}
      footer={
        duplicates.length > 0 ? (
          <>
            <Button onClick={() => setDuplicates([])}>Go back</Button>
            <Button variant="primary" disabled={save.isPending} onClick={() => submit(true)}>
              Add as a separate lead
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" disabled={save.isPending} onClick={() => submit(false)}>
              {lead ? 'Save lead' : 'Add lead'}
            </Button>
          </>
        )
      }
    >
      {duplicates.length > 0 ? (
        <div className="grid gap-3">
          <p>This person may already be in the CRM. Open the existing lead to update it, or add a separate one.</p>
          {duplicates.map((d, i) => (
            <div key={d.id ?? i} className="flex items-center gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{d.fullName}</p>
                <p className="text-[13px] text-muted">
                  {[d.company, d.stageName, d.ownerName && `with ${d.ownerName}`, `added ${relative(d.createdAt)}`]
                    .filter(Boolean)
                    .join(', ')}
                </p>
                <div className="mt-1 flex gap-1">
                  {d.reasons.map((r) => (
                    <Badge key={r} tone="amber">
                      Same {r}
                    </Badge>
                  ))}
                </div>
              </div>
              {d.id && (
                <Button
                  onClick={() => {
                    onOpenChange(false);
                    router.push(`/leads/${d.id}`);
                  }}
                >
                  Open lead
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <Field label="Full name" required error={error('fullName')} className="sm:col-span-2">
            <Input autoFocus autoComplete="off" {...register('fullName')} />
          </Field>
          <Field label="Email" error={error('email')}>
            <Input type="email" autoComplete="off" {...register('email')} />
          </Field>
          <Field label="Phone" error={error('phone')}>
            <Input type="tel" autoComplete="off" {...register('phone')} />
          </Field>
          <Field label="Company" error={error('company')}>
            <Input {...register('company')} />
          </Field>
          <Field label="Job title" error={error('jobTitle')}>
            <Input {...register('jobTitle')} />
          </Field>
          <Field label="Source">
            <Select {...register('sourceId', nullable)}>
              <option value="">None</option>
              {lookups.sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Campaign">
            <Select {...register('campaignId', nullable)}>
              <option value="">None</option>
              {lookups.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          {can('records.assign') && (
            <Field label="Assigned to">
              <Select {...register('ownerId', nullable)}>
                <option value="">Nobody</option>
                {lookups.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Follow up on" error={error('followUpAt')}>
            <Input
              type="datetime-local"
              value={toLocalInput(followUpAt)}
              onChange={(e) => setValue('followUpAt', fromLocalInput(e.target.value))}
            />
          </Field>
          <Field label={`Deal value (${currency ?? ''})`} error={error('dealValue')}>
            <Input
              type="number"
              min="0"
              step="0.01"
              {...register('dealValue', { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) })}
            />
          </Field>
          <Field label="Expected close" error={error('expectedCloseDate')}>
            <Input type="date" {...register('expectedCloseDate', nullable)} />
          </Field>
          <Field label="Tags" hint="Separate with commas" className="sm:col-span-2">
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </Field>
          <CustomFieldInputs
            recordType="LEAD"
            values={custom}
            onChange={setCustom}
            errors={save.error?.details?.customFields as Record<string, string> | undefined}
          />
          <Field label="What they need" error={error('description')} className="sm:col-span-2">
            <Textarea {...register('description')} />
          </Field>
          <details className="sm:col-span-2">
            <summary className="text-muted">Advertising consent</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {(['adUserDataConsent', 'adPersonalizationConsent'] as const).map((name) => (
                <Field
                  key={name}
                  label={name === 'adUserDataConsent' ? 'Use of data for ads' : 'Personalized ads'}
                  hint="Record only what the person told you."
                >
                  <Select {...register(name)}>
                    <option value="UNSPECIFIED">Not recorded</option>
                    <option value="GRANTED">Agreed</option>
                    <option value="DENIED">Declined</option>
                  </Select>
                </Field>
              ))}
            </div>
          </details>
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      )}
    </Drawer>
  );
}
