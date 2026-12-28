'use client';
import type { FormField, LeadForm } from '@pentacrm/contracts';
import {
  Badge,
  Button,
  Checkbox,
  Confirm,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Section,
  Select,
  SkeletonRows,
  Textarea,
  type Tone,
} from '@pentacrm/ui';
import { ArrowDown, ArrowLeft, ArrowUp, FormInput, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useCustomFields } from '@/features/crm/custom-fields';
import { CopyLine } from '@/features/settings/integrations';
import { SettingsHeading } from '@/features/settings/layout';
import { useAction, useApi, useLookups } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { number, relative, titleCase } from '@/lib/format';

const TONE: Record<LeadForm['status'], Tone> = { DRAFT: 'gray', PUBLISHED: 'green', DISABLED: 'amber' };
const CORE: FormField[] = [
  { key: 'fullName', label: 'Full name', type: 'text', required: true },
  { key: 'email', label: 'Email', type: 'email', required: true },
  { key: 'phone', label: 'Phone', type: 'tel', required: false },
  { key: 'company', label: 'Company', type: 'text', required: false },
  { key: 'jobTitle', label: 'Job title', type: 'text', required: false },
  { key: 'description', label: 'How can we help?', type: 'textarea', required: false },
];
const CUSTOM_TYPE = {
  TEXT: 'text',
  TEXTAREA: 'textarea',
  NUMBER: 'number',
  DATE: 'text',
  BOOLEAN: 'checkbox',
  SELECT: 'select',
  URL: 'text',
} as const;

export function FormsPage() {
  const router = useRouter();
  const { data, error, refetch } = useApi<{ data: LeadForm[] }>('/forms');
  const create = useAction(
    () => api<LeadForm>('/forms', { method: 'POST', body: { name: 'New form', fields: CORE.slice(0, 3) } }),
    { onSuccess: (f) => router.push(`/settings/forms/${f.id}`) },
  );
  return (
    <>
      <SettingsHeading
        title="Lead forms"
        intro="Put a form on your website. Each answer becomes a lead with the campaign it came from."
        action={
          <Button variant="primary" disabled={create.isPending} onClick={() => create.mutate()}>
            <Plus /> New form
          </Button>
        }
      />
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : (
        <Section>
          {!data ? (
            <SkeletonRows rows={3} />
          ) : data.data.length === 0 ? (
            <EmptyState icon={<FormInput />} title="No forms yet" />
          ) : (
            <ul>
              {data.data.map((f) => (
                <li key={f.id} className="border-b last:border-b-0">
                  <Link href={`/settings/forms/${f.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-shell">
                    <span className="flex-1 font-medium">{f.name}</span>
                    <span className="text-muted">
                      {number(f.submissionCount)} {f.submissionCount === 1 ? 'answer' : 'answers'}
                    </span>
                    <span className="hidden text-muted sm:inline">Edited {relative(f.updatedAt)}</span>
                    <Badge tone={TONE[f.status]}>{titleCase(f.status)}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  );
}

export function FormBuilderPage({ id }: { id: string }) {
  const { data, error, refetch } = useApi<LeadForm>(`/forms/${id}`);
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  return data ? <Builder key={data.id} form={data} /> : <SkeletonRows />;
}

function Builder({ form }: { form: LeadForm }) {
  const router = useRouter();
  const { users } = useLookups();
  const custom = useCustomFields('LEAD');
  const [draft, setDraft] = useState(form);
  const [origins, setOrigins] = useState(form.allowedOrigins.join('\n'));
  const [deleting, setDeleting] = useState(false);
  const set = (c: Partial<LeadForm>) => setDraft({ ...draft, ...c });
  const available: FormField[] = [
    ...CORE,
    ...custom.map((f): FormField => ({
      key: `cf_${f.key}`,
      label: f.label,
      type: CUSTOM_TYPE[f.type],
      required: f.isRequired,
      ...(f.type === 'SELECT' ? { options: f.options } : {}),
    })),
    { key: 'utm_content', label: 'Hidden value', type: 'hidden', required: false, value: '' },
  ].filter((f) => !draft.fields.some((x) => x.key === f.key)) as FormField[];
  const save = useAction(
    () => {
      const { name, fields, submitLabel, successMessage, redirectUrl, defaultOwnerId } = draft;
      return api(`/forms/${form.id}`, {
        method: 'PUT',
        body: {
          name,
          fields,
          submitLabel,
          successMessage,
          redirectUrl: redirectUrl || null,
          defaultOwnerId,
          allowedOrigins: origins
            .split('\n')
            .map((o) => o.trim())
            .filter(Boolean),
        },
      });
    },
    { success: form.status === 'PUBLISHED' ? 'Form saved. The published form is updated.' : 'Form saved' },
  );
  const status = useAction((s: 'publish' | 'disable') => api(`/forms/${form.id}/${s}`, { method: 'POST' }), {
    success: 'Form updated',
  });
  const remove = useAction(() => api(`/forms/${form.id}`, { method: 'DELETE' }), {
    success: 'Form deleted',
    onSuccess: () => router.replace('/settings/forms'),
  });
  const field = (i: number, changes: Partial<FormField>) =>
    set({ fields: draft.fields.map((f, n) => (n === i ? { ...f, ...changes } : f)) });
  const move = (i: number, by: number) => {
    const fields = [...draft.fields];
    fields.splice(i + by, 0, ...fields.splice(i, 1));
    set({ fields });
  };
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const reachable = draft.fields.some((f) => f.key === 'email' || f.key === 'phone');
  return (
    <div className="grid gap-4">
      <Link href="/settings/forms" className="flex items-center gap-1 text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Lead forms
      </Link>
      <SettingsHeading
        title={form.name}
        action={
          <div className="flex items-center gap-2">
            <Badge tone={TONE[form.status]}>{titleCase(form.status)}</Badge>
            <Button
              disabled={status.isPending}
              onClick={() => status.mutate(form.status === 'PUBLISHED' ? 'disable' : 'publish')}
            >
              {form.status === 'PUBLISHED' ? 'Stop accepting answers' : 'Publish'}
            </Button>
            <Button
              variant="primary"
              disabled={save.isPending || draft.fields.length === 0}
              onClick={() => save.mutate()}
            >
              Save form
            </Button>
          </div>
        }
      />
      {!reachable && (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-warn">
          Add an email or phone field, or you will not be able to answer.
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <Section title="Fields">
            <ol>
              {draft.fields.map((f, i) => (
                <li key={f.key} className="grid gap-2 border-b p-3">
                  <div className="flex items-center gap-1">
                    <Input
                      aria-label={`Label for ${f.key}`}
                      value={f.label}
                      onChange={(e) => field(i, { label: e.target.value })}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${f.label} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${f.label} down`}
                      disabled={i === draft.fields.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${f.label}`}
                      onClick={() => set({ fields: draft.fields.filter((_, n) => n !== i) })}
                    >
                      <X />
                    </Button>
                  </div>
                  <div className="flex items-center gap-4 text-[13px] text-muted">
                    <span>{f.type === 'hidden' ? 'Hidden value' : titleCase(f.type)}</span>
                    {f.type === 'hidden' ? (
                      <Input
                        aria-label="Value"
                        className="h-7"
                        value={f.value ?? ''}
                        onChange={(e) => field(i, { value: e.target.value })}
                      />
                    ) : (
                      <label className="flex items-center gap-1.5">
                        <Checkbox
                          checked={f.required}
                          disabled={f.key === 'fullName'}
                          onCheckedChange={(v) => field(i, { required: v === true })}
                        />{' '}
                        Required
                      </label>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <div className="p-3">
              <Select
                aria-label="Add a field"
                value=""
                onChange={(e) => {
                  const next = available.find((f) => f.key === e.target.value);
                  if (next) set({ fields: [...draft.fields, next] });
                }}
              >
                <option value="">Add a field…</option>
                {available.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
          </Section>
          <Section title="Behavior">
            <div className="grid gap-4 p-4">
              <Field label="Form name" hint="Only your team sees this">
                <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Button text">
                <Input value={draft.submitLabel} onChange={(e) => set({ submitLabel: e.target.value })} />
              </Field>
              <Field label="Message after sending">
                <Textarea value={draft.successMessage} onChange={(e) => set({ successMessage: e.target.value })} />
              </Field>
              <Field label="Or go to this page" hint="Leave empty to show the message">
                <Input
                  type="url"
                  value={draft.redirectUrl ?? ''}
                  onChange={(e) => set({ redirectUrl: e.target.value })}
                />
              </Field>
              <Field label="Assign new leads to">
                <Select
                  value={draft.defaultOwnerId ?? ''}
                  onChange={(e) => set({ defaultOwnerId: e.target.value || null })}
                >
                  <option value="">Nobody</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Websites that may use this form"
                hint="One address per line, such as https://www.example.com. The form is refused everywhere else."
              >
                <Textarea value={origins} onChange={(e) => setOrigins(e.target.value)} />
              </Field>
            </div>
          </Section>
        </div>
        <div className="grid gap-4">
          <Section title="Preview">
            <div className="grid gap-3 p-4">
              {draft.fields
                .filter((f) => f.type !== 'hidden')
                .map((f) =>
                  f.type === 'checkbox' ? (
                    <label key={f.key} className="flex items-center gap-2">
                      <Checkbox /> {f.label}
                    </label>
                  ) : (
                    <Field key={f.key} label={f.label} required={f.required}>
                      {f.type === 'textarea' ? (
                        <Textarea placeholder={f.placeholder} />
                      ) : f.type === 'select' ? (
                        <Select>
                          {f.options?.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </Select>
                      ) : (
                        <Input type={f.type} placeholder={f.placeholder} />
                      )}
                    </Field>
                  ),
                )}
              <Button variant="primary" className="justify-self-start">
                {draft.submitLabel}
              </Button>
            </div>
          </Section>
          <Section title="Add it to your website">
            <div className="grid gap-2 p-4">
              {form.status === 'PUBLISHED' ? (
                <>
                  <p className="text-muted">
                    Paste this where the form should appear. It also remembers which ad brought the visitor.
                  </p>
                  <CopyLine
                    label="Embed code"
                    value={`<script src="${origin}/embed.js" data-pentacrm-form="${form.publicKey}" defer></script>`}
                  />
                </>
              ) : (
                <p className="text-muted">Publish the form to get its embed code.</p>
              )}
            </div>
          </Section>
          <Button variant="ghost" className="justify-self-start text-danger" onClick={() => setDeleting(true)}>
            Delete form
          </Button>
        </div>
      </div>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${form.name}?`}
        description="It stops working on your website at once. Leads it brought in are kept."
        action="Delete form"
        danger
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
