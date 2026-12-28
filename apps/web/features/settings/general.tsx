'use client';
import type { WorkspaceSettings } from '@pentacrm/contracts';
import { Button, ErrorState, Field, Input, Section, Select, SkeletonRows, Switch } from '@pentacrm/ui';
import { useState } from 'react';
import { useAction, useApi, useMe } from '@/hooks/use-api';
import { useScrollToHash } from '@/hooks/use-scroll-to-hash';
import { api } from '@/lib/api';
import { SettingsHeading } from './layout';

export const fieldErrors = (error: { details?: Record<string, unknown> } | null) =>
  (error?.details?.fields ?? {}) as Record<string, string>;

export function GeneralPage() {
  const { data, error, refetch } = useApi<WorkspaceSettings>('/settings');
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  return data ? <GeneralForm initial={data} /> : <SkeletonRows />;
}

function GeneralForm({ initial }: { initial: WorkspaceSettings }) {
  const [form, setForm] = useState(initial);
  const save = useAction(() => api('/settings', { method: 'PATCH', body: form }), { success: 'Settings saved' });
  const errors = fieldErrors(save.error);
  return (
    <>
      <SettingsHeading title="General" />
      <form
        className="grid max-w-lg gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Workspace name" error={errors.name}>
          <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field
          label="Currency"
          error={errors.defaultCurrency}
          hint="Used for new records and for totals. Existing amounts are not converted."
        >
          <Input
            required
            maxLength={3}
            value={form.defaultCurrency}
            onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field
          label="Country"
          error={errors.defaultCountry}
          hint="Two letters, such as US. Phone numbers without a country code are read as numbers from here."
        >
          <Input
            required
            maxLength={2}
            value={form.defaultCountry}
            onChange={(e) => setForm({ ...form, defaultCountry: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field
          label="Time zone"
          error={errors.timezone}
          hint="Decides when a day starts on the dashboard and in reports."
        >
          <Select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
            {[...new Set(['UTC', form.timezone, ...Intl.supportedValuesOf('timeZone')])].map((tz) => (
              <option key={tz}>{tz}</option>
            ))}
          </Select>
        </Field>
        <label className="flex items-start gap-3">
          <Switch
            checked={form.createLeadFromEmail}
            onCheckedChange={(createLeadFromEmail) => setForm({ ...form, createLeadFromEmail })}
          />
          <span>
            <span className="block font-medium">Create leads from incoming email</span>
            <span className="text-muted">When someone new writes to a connected mailbox, add them as a lead.</span>
          </span>
        </label>
        <Button type="submit" variant="primary" className="justify-self-start" disabled={save.isPending}>
          Save settings
        </Button>
      </form>
    </>
  );
}

function PhoneForm({ initial }: { initial: string | null }) {
  const [phone, setPhone] = useState(initial ?? '');
  const save = useAction(() => api('/auth/me', { method: 'PATCH', body: { phone: phone.trim() || null } }), {
    success: 'Phone number saved',
  });
  return (
    <Section id="phone" title="Your phone" className="mb-4 max-w-lg">
      <form
        className="grid gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field
          label="Phone number"
          error={fieldErrors(save.error).phone}
          hint="When you start a call from the CRM, this phone rings first. Customers do not see it."
        >
          <Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="justify-self-start" disabled={save.isPending}>
          Save phone number
        </Button>
      </form>
    </Section>
  );
}

export function ProfilePage() {
  const allow = useAction((automatedEmail: boolean) => api('/auth/me', { method: 'PATCH', body: { automatedEmail } }), {
    success: 'Saved',
  });
  const { data: me } = useMe();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const change = useAction(
    () => api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
    {
      success: 'Password changed. Other devices were signed out.',
      onSuccess: () => {
        setCurrent('');
        setNew('');
      },
    },
  );
  useScrollToHash(!!me);
  if (!me) return <SkeletonRows />;
  return (
    <>
      <SettingsHeading title={me.name} intro={`${me.email}. Your role is ${me.role.name}.`} />
      <PhoneForm initial={me.phone} />
      <Section id="automatic-email" title="Automatic email" className="mb-4 max-w-lg">
        <label className="flex items-start gap-3 p-4">
          <Switch
            checked={me.automatedEmail}
            disabled={allow.isPending}
            onCheckedChange={(automatedEmail) => allow.mutate(automatedEmail)}
          />
          <span>
            Let automations send email from my mailbox
            <span className="block text-[13px] text-muted">Only to leads assigned to you.</span>
          </span>
        </label>
      </Section>
      <Section id="password" title="Change password" className="max-w-lg">
        <form
          className="grid gap-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate();
          }}
        >
          <Field label="Current password">
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
          <Field label="New password" hint="At least 12 characters" error={fieldErrors(change.error).newPassword}>
            <Input
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              value={newPassword}
              onChange={(e) => setNew(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="primary" className="justify-self-start" disabled={change.isPending}>
            Change password
          </Button>
        </form>
      </Section>
    </>
  );
}
