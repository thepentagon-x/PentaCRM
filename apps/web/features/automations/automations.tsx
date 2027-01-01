'use client';
import {
  LEAD_FIELDS,
  TRIGGERS,
  type Automation,
  type AutomationInput,
  type AutomationStep,
  type DescribedAutomation,
  type Execution,
  type Paged,
  type Trigger,
} from '@pentacrm/contracts';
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
  Switch,
  Textarea,
  type Tone,
} from '@pentacrm/ui';
import { ArrowDown, ArrowUp, Plus, Workflow, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ConditionEditor, completeFilter } from '@/components/filter-builder';
import { PageHeader } from '@/components/page';
import { DescribeAutomation } from '@/features/ai/describe-automation';
import { fieldErrors } from '@/features/settings/general';
import { useAction, useApi, useLookups } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { dateTime, number, relative, titleCase } from '@/lib/format';
import { STEP_LABEL } from './labels';

export function AutomationsPage() {
  const { data, error, refetch } = useApi<{ data: Automation[] }>('/automations');
  const toggle = useAction((a: Automation) =>
    api(`/automations/${a.id}`, { method: 'PATCH', body: { isEnabled: !a.isEnabled } }),
  );
  return (
    <>
      <PageHeader title="Automations">
        <Button asChild variant="primary">
          <Link href="/automations/new">
            <Plus /> New automation
          </Link>
        </Button>
      </PageHeader>
      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data ? (
        <SkeletonRows />
      ) : data.data.length === 0 ? (
        <EmptyState icon={<Workflow />} title="No automations yet">
          Let the CRM assign leads, plan tasks and remind people for you.
        </EmptyState>
      ) : (
        <ul>
          {data.data.map((a) => (
            <li key={a.id} className="flex items-center gap-4 border-b px-4 py-3 md:px-6">
              <Switch aria-label={`Run ${a.name}`} checked={a.isEnabled} onCheckedChange={() => toggle.mutate(a)} />
              <Link href={`/automations/${a.id}`} className="min-w-0 flex-1">
                <span className="block font-medium hover:underline">{a.name}</span>
                <span className="block truncate text-muted">{a.description ?? TRIGGERS[a.trigger]}</span>
              </Link>
              <span className="hidden text-right text-[13px] text-muted sm:block">
                {number(a.runCount)} runs{a.lastRunAt && `, last ${relative(a.lastRunAt)}`}
                {a.failureCount > 0 && <span className="block text-danger">{number(a.failureCount)} failed</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function AutomationPage({ id }: { id: string }) {
  const isNew = id === 'new';
  const { data, error, refetch } = useApi<Automation>(isNew ? null : `/automations/${id}`);
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!isNew && !data) return <SkeletonRows />;
  return isNew ? <NewAutomation /> : <Editor key={id} automation={data} />;
}

function NewAutomation() {
  const [start, setStart] = useState<DescribedAutomation | null>(null);
  // A new description starts the editor again with what was made from it.
  const [round, setRound] = useState(0);
  return (
    <Editor
      key={round}
      start={start?.automation ?? undefined}
      intro={
        <DescribeAutomation
          result={start}
          onResult={(result) => {
            setStart(result);
            if (result.automation) setRound(round + 1);
          }}
        />
      }
    />
  );
}

const SCHEDULES: Record<string, string> = {
  '0 * * * *': 'Every hour',
  '0 9 * * *': 'Every day at 9:00',
  '0 9 * * 1-5': 'Every weekday at 9:00',
  '0 9 * * 1': 'Every Monday at 9:00',
};
function blankStep(type: AutomationStep['type']): AutomationStep {
  switch (type) {
    case 'assign_lead':
      return { type, mode: 'round_robin', userIds: [] };
    case 'update_field':
      return { type, field: 'company', value: '' };
    case 'change_stage':
      return { type, stageId: '' };
    case 'create_task':
      return { type, title: 'Call {{lead.fullName}}', priority: 'MEDIUM', dueInHours: 24 };
    case 'send_email':
      return { type, subject: '', body: '' };
    case 'send_notification':
      return { type, to: 'owner', title: '' };
    case 'call_webhook':
      return { type, url: '' };
    case 'create_activity':
      return { type, summary: '' };
    case 'start_conversion':
      return { type, milestone: 'QUALIFIED' };
    case 'delay':
      return { type, minutes: 60 };
    case 'if':
      return { type, conditions: { match: 'all', conditions: [] }, then: [], else: [] };
  }
}

function Editor({
  automation: a,
  start = a,
  intro,
}: {
  automation?: Automation;
  start?: DescribedAutomation['automation'];
  intro?: ReactNode;
}) {
  const router = useRouter();
  const [form, setForm] = useState<AutomationInput & { steps: AutomationStep[] }>({
    name: start?.name ?? '',
    description: start?.description ?? '',
    trigger: start?.trigger ?? 'lead.created',
    schedule: start?.schedule ?? null,
    conditions: start?.conditions ?? { match: 'all', conditions: [] },
    steps: start?.steps ?? [],
    isEnabled: start?.isEnabled ?? false,
  });
  const [deleting, setDeleting] = useState(false);
  const set = (c: Partial<typeof form>) => setForm({ ...form, ...c });
  const conditions = form.conditions ?? { match: 'all' as const, conditions: [] };
  const save = useAction(
    () => {
      const body = {
        ...form,
        conditions: completeFilter(conditions),
        schedule: form.trigger === 'schedule' ? form.schedule : null,
      };
      return a
        ? api<Automation>(`/automations/${a.id}`, { method: 'PUT', body })
        : api<Automation>('/automations', { method: 'POST', body });
    },
    {
      success: 'Automation saved',
      onSuccess: (saved) => {
        if (!a) router.replace(`/automations/${saved.id}`);
      },
    },
  );
  const remove = useAction(() => api(`/automations/${a?.id}`, { method: 'DELETE' }), {
    success: 'Automation deleted',
    onSuccess: () => router.replace('/automations'),
  });
  const errors = Object.values(fieldErrors(save.error));
  return (
    <>
      <PageHeader title={a?.name ?? 'New automation'}>
        <label className="flex items-center gap-2">
          <Switch checked={form.isEnabled} onCheckedChange={(isEnabled) => set({ isEnabled })} />{' '}
          {form.isEnabled ? 'On' : 'Off'}
        </label>
        {a && (
          <Button variant="ghost" className="text-danger" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        )}
        <Button
          variant="primary"
          disabled={!form.name.trim() || form.steps.length === 0 || save.isPending}
          onClick={() => save.mutate()}
        >
          Save automation
        </Button>
      </PageHeader>
      <div className="grid items-start gap-4 p-4 md:px-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid gap-4">
          {intro}
          {errors.length > 0 && (
            <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-danger">
              {errors.join('. ')}
            </p>
          )}
          <Section title="When" hint="What has to happen before the steps run.">
            <div className="grid gap-4 p-4 sm:grid-cols-2">
              <Field label="Name" required>
                <Input value={form.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Starts when">
                <Select
                  value={form.trigger}
                  onChange={(e) =>
                    set({
                      trigger: e.target.value as Trigger,
                      schedule: e.target.value === 'schedule' ? (form.schedule ?? '0 9 * * *') : null,
                    })
                  }
                >
                  {Object.entries(TRIGGERS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              {form.trigger === 'schedule' && (
                <Field label="How often" hint="In the workspace time zone. Runs once for each matching lead.">
                  <Select value={form.schedule ?? ''} onChange={(e) => set({ schedule: e.target.value })}>
                    {form.schedule && !SCHEDULES[form.schedule] && <option>{form.schedule}</option>}
                    {Object.entries(SCHEDULES).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label="Description" className="sm:col-span-2">
                <Input value={form.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
              </Field>
            </div>
          </Section>
          <Section
            title="Only for leads where"
            hint="The steps run only if the lead matches. Leave it empty for every lead."
          >
            <div className="p-4">
              {conditions.conditions.length === 0 && (
                <p className="mb-2 text-muted">Every lead. Add a condition to narrow it down.</p>
              )}
              <ConditionEditor group={conditions} fields={LEAD_FIELDS} onChange={(c) => set({ conditions: c })} />
            </div>
          </Section>
          <Section title="Do this" hint="The steps run from top to bottom.">
            <div className="p-4">
              <Steps steps={form.steps} onChange={(steps) => set({ steps })} />
              <p className="mt-3 text-xs text-muted">
                Texts can include {'{{lead.fullName}}'}, {'{{lead.company}}'} and {'{{owner.name}}'}.
              </p>
            </div>
          </Section>
        </div>
        {a && <Runs id={a.id} />}
      </div>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${a?.name}?`}
        description="Waiting runs are stopped and its run history is removed."
        action="Delete automation"
        danger
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

/** The type is widened on purpose: branch steps are a subset of all steps, and "if" is not offered inside a branch. */
function Steps({
  steps,
  onChange,
  nested,
}: {
  steps: AutomationStep[];
  onChange: (steps: AutomationStep[]) => void;
  nested?: boolean;
}) {
  const move = (i: number, by: number) => {
    const next = [...steps];
    next.splice(i + by, 0, ...next.splice(i, 1));
    onChange(next);
  };
  return (
    <div className="grid gap-2">
      <ol className="grid gap-2">
        {steps.map((step, i) => (
          <li key={i} className="rounded-md border">
            <div className="flex items-center gap-1 border-b bg-shell px-3 py-1">
              <span className="flex-1 font-medium">
                {i + 1}. {STEP_LABEL[step.type]}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Move step up"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Move step down"
                disabled={i === steps.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove step"
                onClick={() => onChange(steps.filter((_, n) => n !== i))}
              >
                <X />
              </Button>
            </div>
            <div className="grid gap-3 p-3">
              <StepFields step={step} onChange={(s) => onChange(steps.map((x, n) => (n === i ? s : x)))} />
            </div>
          </li>
        ))}
      </ol>
      <Select
        aria-label="Add a step"
        className="w-auto justify-self-start"
        value=""
        onChange={(e) => e.target.value && onChange([...steps, blankStep(e.target.value as AutomationStep['type'])])}
      >
        <option value="">Add a step…</option>
        {Object.entries(STEP_LABEL)
          .filter(([key]) => !nested || key !== 'if')
          .map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
      </Select>
    </div>
  );
}

const FIELD_CHOICES = {
  company: 'Company',
  jobTitle: 'Job title',
  adPlatform: 'Ad platform',
  dealValue: 'Deal value',
  followUpAt: 'Follow-up date',
  description: 'Description',
};
function StepFields({
  step: s,
  onChange,
}: {
  step: AutomationStep;
  onChange: (step: AutomationStep) => void;
}): ReactNode {
  const { users, leadStages } = useLookups();
  switch (s.type) {
    case 'assign_lead':
      return (
        <>
          <Field label="How">
            <Select
              value={s.mode}
              onChange={(e) =>
                onChange({
                  ...s,
                  mode: e.target.value as 'user' | 'round_robin',
                  userIds: s.userIds.slice(0, e.target.value === 'user' ? 1 : undefined),
                })
              }
            >
              <option value="round_robin">Take turns between these people</option>
              <option value="user">Always the same person</option>
            </Select>
          </Field>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {users.map((u) => (
              <label key={u.id} className="flex items-center gap-2">
                <Checkbox
                  checked={s.userIds.includes(u.id)}
                  onCheckedChange={(on) =>
                    onChange({
                      ...s,
                      userIds: on
                        ? s.mode === 'user'
                          ? [u.id]
                          : [...s.userIds, u.id]
                        : s.userIds.filter((x) => x !== u.id),
                    })
                  }
                />{' '}
                {u.name}
              </label>
            ))}
          </div>
        </>
      );
    case 'update_field':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Field">
            <Select
              value={s.field}
              onChange={(e) => onChange({ ...s, field: e.target.value as typeof s.field, value: '' })}
            >
              {Object.entries(FIELD_CHOICES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          {s.field === 'followUpAt' ? (
            <Field label="Days from now">
              <Input
                type="number"
                min="0"
                value={String(s.value ?? '')}
                onChange={(e) => onChange({ ...s, value: e.target.value === '' ? null : e.target.valueAsNumber })}
              />
            </Field>
          ) : (
            <Field label="New value" hint="Leave empty to clear it">
              <Input
                type={s.field === 'dealValue' ? 'number' : 'text'}
                value={String(s.value ?? '')}
                onChange={(e) =>
                  onChange({
                    ...s,
                    value:
                      e.target.value === '' ? null : s.field === 'dealValue' ? e.target.valueAsNumber : e.target.value,
                  })
                }
              />
            </Field>
          )}
        </div>
      );
    case 'change_stage':
      return (
        <Field label="Stage">
          <Select value={s.stageId} onChange={(e) => onChange({ ...s, stageId: e.target.value })}>
            <option value="">Choose a stage</option>
            {leadStages.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
      );
    case 'create_task':
      return (
        <>
          <Field label="Title">
            <Input value={s.title} onChange={(e) => onChange({ ...s, title: e.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Due after (hours)">
              <Input
                type="number"
                min="0"
                value={s.dueInHours}
                onChange={(e) => onChange({ ...s, dueInHours: e.target.valueAsNumber || 0 })}
              />
            </Field>
            <Field label="Priority">
              <Select
                value={s.priority}
                onChange={(e) => onChange({ ...s, priority: e.target.value as typeof s.priority })}
              >
                {['LOW', 'MEDIUM', 'HIGH'].map((p) => (
                  <option key={p} value={p}>
                    {titleCase(p)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </>
      );
    case 'send_email':
      return (
        <>
          <p className="text-[13px] text-muted">
            Sent from the mailbox of the person the lead is assigned to, if they allowed it in their profile.
          </p>
          <Field label="Subject">
            <Input value={s.subject} onChange={(e) => onChange({ ...s, subject: e.target.value })} />
          </Field>
          <Field label="Message">
            <Textarea value={s.body} onChange={(e) => onChange({ ...s, body: e.target.value })} />
          </Field>
        </>
      );
    case 'send_notification':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Who">
            <Select value={s.to} onChange={(e) => onChange({ ...s, to: e.target.value as typeof s.to })}>
              <option value="owner">The assigned person</option>
              <option value="managers">All managers</option>
            </Select>
          </Field>
          <Field label="Text">
            <Input value={s.title} onChange={(e) => onChange({ ...s, title: e.target.value })} />
          </Field>
        </div>
      );
    case 'call_webhook':
      return (
        <Field label="Address" hint="Must be a public https:// address. The lead is sent as JSON.">
          <Input type="url" value={s.url} onChange={(e) => onChange({ ...s, url: e.target.value })} />
        </Field>
      );
    case 'create_activity':
      return (
        <Field label="Text">
          <Input value={s.summary} onChange={(e) => onChange({ ...s, summary: e.target.value })} />
        </Field>
      );
    case 'start_conversion':
      return (
        <Field label="Milestone" hint="Sent only if the lead has really reached it, and only once.">
          <Select
            value={s.milestone}
            onChange={(e) => onChange({ ...s, milestone: e.target.value as typeof s.milestone })}
          >
            <option value="QUALIFIED">Qualified</option>
            <option value="NOT_QUALIFIED">Not qualified</option>
            <option value="CLOSED_WON">Closed won</option>
          </Select>
        </Field>
      );
    case 'delay':
      return (
        <Field label="Minutes">
          <Input
            type="number"
            min="1"
            value={s.minutes}
            onChange={(e) => onChange({ ...s, minutes: e.target.valueAsNumber || 1 })}
          />
        </Field>
      );
    case 'if':
      return (
        <>
          <ConditionEditor
            group={s.conditions}
            fields={LEAD_FIELDS}
            onChange={(conditions) => onChange({ ...s, conditions })}
          />
          <p className="font-medium">Then</p>
          <Steps nested steps={s.then} onChange={(then) => onChange({ ...s, then: then as typeof s.then })} />
          <p className="font-medium">Otherwise</p>
          <Steps nested steps={s.else} onChange={(other) => onChange({ ...s, else: other as typeof s.else })} />
        </>
      );
  }
}

const RUN_TONE: Record<Execution['status'], Tone> = {
  RUNNING: 'blue',
  WAITING: 'amber',
  SUCCEEDED: 'green',
  SKIPPED: 'gray',
  FAILED: 'red',
};
function Runs({ id }: { id: string }) {
  const retry = useAction((run: string) => api(`/automations/${id}/executions/${run}/retry`, { method: 'POST' }), {
    success: 'The run continues in a moment',
  });
  const { data } = useApi<Paged<Execution>>(
    `/automations/${id}/executions`,
    { pageSize: 25 },
    { refetchInterval: 10_000 },
  );
  return (
    <Section title="Recent runs">
      {!data ? (
        <SkeletonRows rows={4} />
      ) : data.data.length === 0 ? (
        <EmptyState title="It has not run yet" />
      ) : (
        <ul>
          {data.data.map((x) => (
            <li key={x.id} className="border-b last:border-b-0">
              <details>
                <summary className="flex items-center gap-2 px-4 py-2">
                  <Badge tone={RUN_TONE[x.status]}>{titleCase(x.status)}</Badge>
                  <span className="min-w-0 flex-1 truncate">{x.record?.name ?? 'No record'}</span>
                  <span className="text-[13px] text-muted">{relative(x.startedAt)}</span>
                </summary>
                <ol className="grid gap-1 px-4 pb-3 text-[13px]">
                  {x.log.map((l, i) => (
                    <li key={i}>
                      {STEP_LABEL[l.step as AutomationStep['type']] ?? titleCase(l.step)}:{' '}
                      {titleCase(l.outcome).toLowerCase()}
                      {l.detail && <span className="text-muted">. {l.detail}</span>}{' '}
                      <span className="text-muted">{dateTime(l.at)}</span>
                    </li>
                  ))}
                  {x.error && <li className={x.status === 'FAILED' ? 'text-danger' : 'text-muted'}>{x.error}</li>}
                  {x.status === 'FAILED' && (
                    <li>
                      <Button disabled={retry.isPending} onClick={() => retry.mutate(x.id)}>
                        Try again from this step
                      </Button>
                    </li>
                  )}
                </ol>
              </details>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
