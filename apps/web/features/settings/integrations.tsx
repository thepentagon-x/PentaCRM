'use client';
import type { ConnectionStatus, Connector, OutsideForms, Paged, WebhookEvent } from '@pentacrm/contracts';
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
  toast,
  type Tone,
  Switch,
} from '@pentacrm/ui';
import { ArrowLeft, Copy } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { Details } from '@/components/details';
import { ConnectorLogo } from '@/components/connector-logo';
import { useAction, useApi, useCan, useLookups, useMe } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { dateTime, relative, titleCase } from '@/lib/format';
import { fieldErrors } from './general';
import { SettingsHeading } from './layout';

const STATUS: Record<ConnectionStatus, { tone: Tone; label: string; text: string }> = {
  NOT_CONFIGURED: { tone: 'gray', label: 'Not configured', text: 'Fill in the settings below to use it.' },
  DEMO: { tone: 'amber', label: 'Demo', text: 'Uses a built-in simulator. Nothing is sent to the real service.' },
  CONNECTED: { tone: 'green', label: 'Connected', text: 'The last check reached the service.' },
  SYNCING: { tone: 'blue', label: 'Syncing', text: 'Fetching new data now.' },
  ERROR: { tone: 'red', label: 'Error', text: 'The last check or sync failed.' },
  DISCONNECTED: { tone: 'gray', label: 'Disconnected', text: 'No access at the moment. Connect to use it.' },
};
const statusOf = (c: Connector) => c.connection?.status ?? (c.signIn === 'ready' ? 'DISCONNECTED' : 'NOT_CONFIGURED');
/** A service that only calls us cannot be asked whether it works, so the page does not claim it was. */
const statusText = (c: Connector) =>
  statusOf(c) !== 'DEMO' && c.signIn === 'needs_app'
    ? 'The Google app has to be set up on the server first.'
    : statusOf(c) === 'CONNECTED' && c.capabilities.includes('leads') && !c.capabilities.includes('sync')
      ? c.connection?.lastSyncAt
        ? 'Receiving events.'
        : 'Ready. No event has arrived yet.'
      : STATUS[statusOf(c)].text;
export const ConnectionBadge = ({ status }: { status: ConnectionStatus }) => (
  <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
);
const CATEGORIES = {
  website: 'Your website',
  email: 'Email',
  advertising: 'Advertising',
  messaging: 'Messaging',
  telephony: 'Phone calls',
} as const;

export function IntegrationsPage() {
  const { data, error, refetch } = useApi<{ data: Connector[] }>('/connectors');
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  return (
    <>
      <SettingsHeading title="Integrations" intro="Connect the services your team already uses." />
      {!data ? (
        <SkeletonRows />
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {(Object.keys(CATEGORIES) as (keyof typeof CATEGORIES)[]).map((category) => (
            <Section key={category} title={CATEGORIES[category]}>
              <ul>
                {data.data
                  .filter((c) => c.category === category)
                  .map((c) => (
                    <li key={c.key} className="border-b last:border-b-0">
                      <Link
                        href={`/settings/integrations/${c.key}`}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-shell"
                      >
                        <ConnectorLogo connectorKey={c.key} />
                        <span className="min-w-0 flex-1 basis-60">
                          <span className="block font-medium">{c.name}</span>
                          <span className="block text-muted">{c.description}</span>
                          {statusOf(c) === 'ERROR' && c.connection?.lastError && (
                            <span className="block text-danger">{c.connection.lastError}</span>
                          )}
                        </span>
                        <span className="text-[13px] text-muted">
                          {c.connection?.lastSyncAt && `Synced ${relative(c.connection.lastSyncAt)}`}
                        </span>
                        <ConnectionBadge status={statusOf(c)} />
                      </Link>
                    </li>
                  ))}
              </ul>
            </Section>
          ))}
        </div>
      )}
    </>
  );
}

export function ConnectorPage({ connectorKey }: { connectorKey: string }) {
  const can = useCan();
  const demoMode = useMe().data?.workspace.demoMode;
  const failed = useSearchParams().get('error');
  const {
    data: c,
    error,
    refetch,
  } = useApi<Connector>(`/connectors/${connectorKey}`, undefined, { refetchInterval: 15_000 });
  const [confirm, setConfirm] = useState(false);
  const act = (name: string, success: string) => ({
    run: () => api(`/connectors/${connectorKey}/${name}`, { method: 'POST' }),
    success,
  });
  const connect = useAction(() => api<{ url: string }>(`/connectors/${connectorKey}/connect`, { method: 'POST' }), {
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const check = useAction(act('check', '').run, { success: 'The service answered' });
  const sync = useAction(act('sync', '').run, { success: 'Sync started' });
  const share = useAction(
    (isShared: boolean) => api(`/connectors/${connectorKey}/shared`, { method: 'PUT', body: { isShared } }),
    { success: 'Saved' },
  );
  const disconnect = useAction(act('disconnect', '').run, { success: 'Done' });
  if (error && !c) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!c) return <SkeletonRows />;
  const status = statusOf(c);
  const manage = c.scope === 'user' || can('connectors.manage');
  const isMailbox = c.capabilities.includes('email');
  const storedEmails = c.connection?.storedEmails ?? 0;
  const live = status === 'CONNECTED' || status === 'SYNCING' || status === 'ERROR' || status === 'DEMO';
  return (
    <div className="grid grid-cols-1 gap-4">
      <Link href="/settings/integrations" className="flex items-center gap-1 text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Integrations
      </Link>
      <ConnectorLogo connectorKey={c.key} large />
      <SettingsHeading
        title={c.name}
        intro={c.description}
        action={
          manage && (
            <div className="flex flex-wrap gap-2">
              {live && (
                <Button
                  tip="Asks the service whether the connection still works"
                  disabled={check.isPending}
                  onClick={() => check.mutate()}
                >
                  Check now
                </Button>
              )}
              {live && c.capabilities.includes('sync') && (
                <Button
                  tip="Fetches new data now instead of waiting"
                  disabled={sync.isPending || status === 'SYNCING'}
                  onClick={() => sync.mutate()}
                >
                  Sync now
                </Button>
              )}
              {(c.signIn === 'ready' || (c.signIn === 'needs_app' && demoMode)) && (
                <Button variant="primary" disabled={connect.isPending} onClick={() => connect.mutate()}>
                  {live && status !== 'DEMO' ? 'Connect again' : 'Connect'}
                </Button>
              )}
              {(live || storedEmails > 0) && (
                <Button
                  tip={
                    isMailbox
                      ? 'Removes the access and the emails of this mailbox from the CRM'
                      : 'Removes the access. Your records stay.'
                  }
                  onClick={() => setConfirm(true)}
                >
                  {live ? 'Disconnect' : 'Remove its emails'}
                </Button>
              )}
            </div>
          )
        }
      />
      {failed && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-danger">
          The connection was not completed. Try again, and accept the requested access. If it keeps failing, ask your
          administrator to check the app on the server.
        </p>
      )}
      <Section title="Status" hint="Whether the CRM could reach the service the last time it tried.">
        <Details
          rows={[
            [
              'State',
              <span key="s" className="flex flex-wrap items-center gap-2">
                <ConnectionBadge status={status} /> {statusText(c)}
              </span>,
            ],
            ...(c.connection?.lastError
              ? [
                  [
                    'Problem',
                    <span key="e" className="text-danger">
                      {c.connection.lastError}
                    </span>,
                  ] as [string, React.ReactNode],
                ]
              : []),
            ['Account', c.connection?.accountLabel],
            ['Last checked', c.connection?.lastHealthCheckAt && dateTime(c.connection.lastHealthCheckAt)],
            [
              c.capabilities.includes('webhooks') ? 'Last event' : 'Last synced',
              c.connection?.lastSyncAt && dateTime(c.connection.lastSyncAt),
            ],
            ['Access expires', c.connection?.authExpiresAt && dateTime(c.connection.authExpiresAt)],
            ['Version', c.version],
          ]}
        />
      </Section>
      {c.teamMailbox && (
        <p className="rounded-md bg-shell px-3 py-2">
          The team shares the mailbox {c.teamMailbox}. You can send from it without connecting your own.
        </p>
      )}
      {c.scope === 'user' && c.capabilities.includes('email') && live && can('connectors.manage') && (
        <Section title="Team mailbox">
          <label className="flex items-start gap-3 p-4">
            <Switch
              checked={!!c.connection?.isShared}
              disabled={share.isPending || (!c.connection?.isShared && !!c.teamMailbox)}
              onCheckedChange={(isShared) => share.mutate(isShared)}
            />
            <span>
              Let the team use this mailbox
              <span className="block text-[13px] text-muted">
                Everyone can send from this address under their own name, and answer email that belongs to a lead or
                deal they can open. Your other email stays visible only to you.
              </span>
            </span>
          </label>
          <p className="border-t px-4 py-3 text-[13px] text-muted">
            Someone who writes for the first time has no lead yet, so only you see their email. To let the team see it,
            turn on “Create leads from incoming email” in{' '}
            <Link href="/settings/general" className="link">
              General settings
            </Link>
            .
          </p>
        </Section>
      )}
      {c.webhookUrl && (
        <Section
          title={c.category === 'website' ? 'API address' : 'Webhook address'}
          hint="A web address of the CRM. The service calls it when something new happens."
        >
          <div className="grid gap-2 p-4">
            <p className="text-muted">
              {c.category === 'website'
                ? 'The server behind your forms sends each submission here with POST, and the API key in the x-api-key header. GET lists what arrived.'
                : 'Paste this into the service so it can send you new events.'}
            </p>
            <CopyLine label={c.category === 'website' ? 'API address' : 'Webhook address'} value={c.webhookUrl} />
          </div>
        </Section>
      )}
      {c.configFields.length > 0 && manage && <ConfigForm key={c.connection?.id ?? 'new'} connector={c} />}
      {c.capabilities.includes('leads') && c.capabilities.includes('sync') && live && can('connectors.manage') && (
        <FormMapping connectorKey={c.key} />
      )}
      {c.capabilities.includes('webhooks') && can('connectors.manage') && (
        <Events connectorKey={c.key} canTest={live} />
      )}
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={live ? `Disconnect ${c.name}?` : 'Remove the emails of this mailbox?'}
        description={
          isMailbox
            ? `This removes ${storedEmails === 1 ? '1 email' : `${storedEmails.toLocaleString()} emails`} of this mailbox from the CRM for everyone, with attachments, drafts and email that is waiting to be sent. Leads and contacts stay, and nothing is deleted in ${c.name} itself. This cannot be undone.`
            : 'Stored access is erased and syncing stops. Records already in the CRM stay.'
        }
        action={live ? 'Disconnect' : 'Remove emails'}
        danger
        onConfirm={() => disconnect.mutate()}
      />
    </div>
  );
}

export function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <Input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} />
      <Button onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success('Copied'))}>
        <Copy /> Copy
      </Button>
    </div>
  );
}

/** 128 random bits. */
const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

function ConfigForm({ connector: c }: { connector: Connector }) {
  const [config, setConfig] = useState<Record<string, string | number | boolean | null>>(() =>
    Object.fromEntries(
      c.configFields
        .filter((f) => f.type !== 'secret')
        .map((f) => [f.key, (c.connection?.config[f.key] as string | undefined) ?? null]),
    ),
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  /** Made up here and shown once, so it can be copied into the service before it is saved. */
  const [created, setCreated] = useState<string[]>([]);
  const save = useAction(
    () =>
      api(`/connectors/${c.key}/config`, {
        method: 'PUT',
        body: { config, secrets: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v)) },
      }),
    {
      success: 'Settings saved',
      onSuccess: () => {
        setSecrets({});
        setCreated([]);
      },
    },
  );
  const errors = fieldErrors(save.error);
  return (
    <Section title="Settings">
      <form
        className="grid max-w-lg gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {c.configFields.map((f) => {
          const stored = c.connection?.secretsSet.includes(f.key);
          const value = config[f.key];
          if (f.type === 'boolean')
            return (
              <label key={f.key} className="flex items-start gap-2">
                <Checkbox
                  className="mt-0.5"
                  checked={value === true}
                  onCheckedChange={(v) => setConfig({ ...config, [f.key]: v === true })}
                />
                <span>
                  {f.label}
                  {f.help && <span className="block text-xs text-muted">{f.help}</span>}
                </span>
              </label>
            );
          return (
            <div key={f.key} className="grid gap-2">
              <Field label={f.label} required={f.required && !stored} error={errors[f.key]} hint={f.help}>
                {f.type === 'select' ? (
                  <Select
                    value={String(value ?? '')}
                    onChange={(e) => setConfig({ ...config, [f.key]: e.target.value || null })}
                  >
                    <option value="">Choose…</option>
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                ) : f.type === 'secret' ? (
                  <Input
                    type={created.includes(f.key) ? 'text' : 'password'}
                    autoComplete="off"
                    placeholder={stored ? 'Saved. Type to replace it.' : ''}
                    value={secrets[f.key] ?? ''}
                    onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })}
                  />
                ) : (
                  <Input
                    type={f.type}
                    value={String(value ?? '')}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        [f.key]:
                          e.target.value === '' ? null : f.type === 'number' ? e.target.valueAsNumber : e.target.value,
                      })
                    }
                  />
                )}
              </Field>
              {f.canCreate && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setSecrets({ ...secrets, [f.key]: randomKey() });
                      setCreated([...created, f.key]);
                    }}
                  >
                    {stored ? 'Create a new key' : 'Create a key'}
                  </Button>
                  {created.includes(f.key) && (
                    <>
                      <Button
                        size="sm"
                        onClick={() =>
                          void navigator.clipboard.writeText(secrets[f.key] ?? '').then(() => toast.success('Copied'))
                        }
                      >
                        <Copy /> Copy
                      </Button>
                      <span className="text-xs text-muted">Copy it now, then save. It is not shown again.</span>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <Button type="submit" variant="primary" className="justify-self-start" disabled={save.isPending}>
          Save settings
        </Button>
      </form>
    </Section>
  );
}

const LEAD_FIELDS = [
  ['fullName', 'Full name'],
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['company', 'Company'],
  ['jobTitle', 'Job title'],
] as const;
/** The forms on the other side, and which field each answer fills. */
function FormMapping({ connectorKey }: { connectorKey: string }) {
  const { data, error, refetch } = useApi<OutsideForms>(`/connectors/${connectorKey}/forms`, undefined, {
    staleTime: 60_000,
  });
  const { customFields } = useLookups();
  const [changes, setChanges] = useState<Record<string, string>>({});
  const save = useAction(
    (mapping: Record<string, string>) =>
      api(`/connectors/${connectorKey}/mapping`, { method: 'PUT', body: { mapping } }),
    { success: 'Fields saved. They apply to new leads.', onSuccess: () => setChanges({}) },
  );
  const mapping = { ...data?.mapping, ...changes };
  return (
    <Section title="Lead forms">
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows rows={3} />
      ) : data.data.length === 0 ? (
        <EmptyState title="No forms yet">Forms you create for this page appear here.</EmptyState>
      ) : (
        <form
          className="grid gap-5 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(Object.fromEntries(Object.entries(mapping).filter(([, target]) => target)));
          }}
        >
          <p className="text-muted">
            Choose where each answer goes. The same question goes to the same field in every form.
          </p>
          {data.data.map((form) => (
            <fieldset key={form.id} className="grid gap-2">
              <legend className="mb-2 flex items-center gap-2 font-medium">
                {form.name} {!form.isActive && <Badge tone="gray">Not active</Badge>}
              </legend>
              {form.questions.map((q) => (
                <label key={q.key} className="grid items-center gap-1 sm:grid-cols-2 sm:gap-4">
                  <span className="break-words">{q.label}</span>
                  {q.isKnown ? (
                    <span className="text-muted">Filled in automatically</span>
                  ) : (
                    <Select
                      value={mapping[q.key] ?? ''}
                      onChange={(e) => setChanges({ ...changes, [q.key]: e.target.value })}
                    >
                      <option value="">Description</option>
                      {LEAD_FIELDS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                      {customFields
                        .filter((f) => f.recordType === 'LEAD')
                        .map((f) => (
                          <option key={f.key} value={`cf_${f.key}`}>
                            {f.label}
                          </option>
                        ))}
                    </Select>
                  )}
                </label>
              ))}
            </fieldset>
          ))}
          <Button type="submit" variant="primary" className="justify-self-start" disabled={save.isPending}>
            Save fields
          </Button>
        </form>
      )}
    </Section>
  );
}

const EVENT_TONE = {
  RECEIVED: 'gray',
  PROCESSING: 'blue',
  PROCESSED: 'green',
  DUPLICATE: 'gray',
  FAILED: 'red',
} as const;
function Events({ connectorKey, canTest }: { connectorKey: string; canTest: boolean }) {
  const [page, setPage] = useState(1);
  const { data, error } = useApi<Paged<WebhookEvent>>(
    `/connectors/${connectorKey}/events`,
    { page, pageSize: 10 },
    { refetchInterval: 15_000 },
  );
  const replay = useAction((id: string) => api(`/webhook-events/${id}/replay`, { method: 'POST' }), {
    success: 'Queued again',
  });
  const test = useAction(() => api(`/connectors/${connectorKey}/test-event`, { method: 'POST' }), {
    success: 'Test event sent. It uses an invented person tagged “Test”.',
  });
  return (
    <Section
      title="Received events"
      hint="Everything the service sent to the CRM, and what became of it."
      action={
        canTest && (
          <Button size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
            Send a test event
          </Button>
        )
      }
    >
      <DataTable
        label="Received events"
        rows={data?.data}
        error={error}
        empty={<EmptyState title="No events yet">Send a test from the service to see it here.</EmptyState>}
        columns={[
          { key: 'at', label: 'Received', cell: (e) => dateTime(e.receivedAt) },
          {
            key: 'status',
            label: 'Result',
            cell: (e) => (
              <span className="flex gap-1">
                <Badge tone={EVENT_TONE[e.status]}>{titleCase(e.status)}</Badge>
                {e.isTest && <Badge tone="amber">Test</Badge>}
              </span>
            ),
          },
          {
            key: 'detail',
            label: 'Details',
            cell: (e) =>
              e.error ??
              (e.resultLeadId ? (
                <Link href={`/leads/${e.resultLeadId}`} className="link">
                  Open lead
                </Link>
              ) : (
                '–'
              )),
          },
          { key: 'attempts', label: 'Attempts', align: 'right', cell: (e) => e.attempts },
          {
            key: 'actions',
            label: '',
            align: 'right',
            cell: (e) =>
              e.status === 'FAILED' && (
                <Button size="sm" onClick={() => replay.mutate(e.id)}>
                  Process again
                </Button>
              ),
          },
        ]}
        paging={data && { ...data, onPage: setPage }}
      />
    </Section>
  );
}
