'use client';
import {
  type Campaign,
  type Color,
  type CustomField,
  type CustomFieldType,
  type DealStage,
  type LeadStage,
  type Paged,
  type Source,
} from '@pentacrm/contracts';
import { STAGE_REQUIRABLE_FIELDS } from '@pentacrm/domain/stages';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  Section,
  Select,
  SkeletonRows,
  Switch,
  Textarea,
  asTone,
  cn,
  tones,
} from '@pentacrm/ui';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { useAction, useApi } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { money, number, titleCase } from '@/lib/format';
import { SettingsHeading } from './layout';

type Kind = 'lead-stages' | 'deal-stages';
type Stage = Partial<LeadStage & DealStage> &
  Pick<LeadStage, 'id' | 'name' | 'color' | 'category' | 'isActive' | 'isDefault' | 'position'>;
const COLORS = Object.keys(tones) as Color[];
const CATEGORY = {
  OPEN: ['Open', 'Still being worked on'],
  QUALIFIED: ['Qualified', 'Reaching it records a qualified lead conversion'],
  NOT_QUALIFIED: ['Not qualified', 'Ends the pipeline for a lead that was never right, and records it as a conversion'],
  WON: ['Won', 'Reaching it records a closed won conversion'],
  LOST: ['Lost', 'Ends the pipeline without a sale'],
} as const;

export const PipelinesPage = () => (
  <div className="grid grid-cols-1 gap-8">
    <Pipeline
      kind="lead-stages"
      title="Lead pipeline"
      intro="The order here is the order of the columns on the board."
    />
    <Pipeline kind="deal-stages" title="Deal pipeline" />
  </div>
);

function Pipeline({ kind, title, intro }: { kind: Kind; title: string; intro?: string }) {
  const { data } = useApi<{ data: Stage[] }>(`/${kind}`);
  const [open, setOpen] = useState<Stage | 'new' | null>(null);
  const stages = data?.data ?? [];
  const reorder = useAction((ids: string[]) => api(`/${kind}/order`, { method: 'PUT', body: { ids } }));
  const move = (index: number, by: number) => {
    const ids = stages.map((s) => s.id);
    ids.splice(index + by, 0, ...ids.splice(index, 1));
    reorder.mutate(ids);
  };
  return (
    <div>
      <SettingsHeading
        title={title}
        intro={intro}
        action={
          <Button onClick={() => setOpen('new')}>
            <Plus /> New stage
          </Button>
        }
      />
      <Section>
        {!data ? (
          <SkeletonRows rows={5} />
        ) : (
          <ol>
            {stages.map((s, i) => {
              const count = s.leadCount ?? s.dealCount ?? 0;
              return (
                <li key={s.id} className="flex items-center gap-3 border-b px-4 py-2 last:border-b-0">
                  <span className={cn('h-6 w-1 rounded-full', tones[asTone(s.color)].solid)} />
                  <span className={cn('font-medium', !s.isActive && 'text-muted')}>{s.name}</span>
                  <Badge>{CATEGORY[s.category][0]}</Badge>
                  {s.isDefault && <Badge tone="teal">Starts here</Badge>}
                  {!s.isActive && <Badge tone="amber">Disabled</Badge>}
                  <span className="ml-auto text-[13px] text-muted">
                    {s.probability !== undefined && `${s.probability}%, `}
                    {number(count)}{' '}
                    {kind === 'lead-stages' ? (count === 1 ? 'lead' : 'leads') : count === 1 ? 'deal' : 'deals'}
                  </span>
                  <span className="flex">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${s.name} up`}
                      disabled={i === 0 || reorder.isPending}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${s.name} down`}
                      disabled={i === stages.length - 1 || reorder.isPending}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${s.name}`} onClick={() => setOpen(s)}>
                      <Pencil />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </Section>
      {open && (
        <StageDrawer
          kind={kind}
          stage={open === 'new' ? undefined : open}
          stages={stages}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function StageDrawer({
  kind,
  stage,
  stages,
  onClose,
}: {
  kind: Kind;
  stage?: Stage;
  stages: Stage[];
  onClose: () => void;
}) {
  const isLead = kind === 'lead-stages';
  const [form, setForm] = useState({
    name: stage?.name ?? '',
    color: stage?.color ?? ('gray' as Color),
    category: stage?.category ?? ('OPEN' as Stage['category']),
    isActive: stage?.isActive ?? true,
    isDefault: stage?.isDefault ?? false,
    metricKey: stage?.metricKey ?? null,
    requiredFields: stage?.requiredFields ?? [],
    allowedStageIds: stage?.allowedStageIds ?? [],
    probability: stage?.probability ?? 0,
  });
  const set = (c: Partial<typeof form>) => setForm({ ...form, ...c });
  const save = useAction(
    () => {
      const { metricKey, requiredFields, allowedStageIds, probability, ...common } = form;
      const body = isLead ? { ...common, metricKey, requiredFields, allowedStageIds } : { ...common, probability };
      return stage ? api(`/${kind}/${stage.id}`, { method: 'PUT', body }) : api(`/${kind}`, { method: 'POST', body });
    },
    { success: 'Stage saved', onSuccess: onClose },
  );
  const remove = useAction(() => api(`/${kind}/${stage?.id}`, { method: 'DELETE' }), {
    success: 'Stage deleted',
    onSuccess: onClose,
  });
  const used = (stage?.leadCount ?? stage?.dealCount ?? 0) > 0;
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list, value] : list.filter((x) => x !== value);
  return (
    <Drawer
      open
      onOpenChange={onClose}
      title={stage ? 'Edit stage' : 'New stage'}
      footer={
        <>
          {stage && !used && !stage.isDefault && (
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => remove.mutate()}>
              Delete stage
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
            Save stage
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required>
          <Input value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium">Color</legend>
          <div className="flex gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={titleCase(c)}
                aria-pressed={form.color === c}
                onClick={() => set({ color: c })}
                className={cn(
                  'size-6 rounded-full',
                  tones[c].solid,
                  form.color === c && 'ring-2 ring-ink ring-offset-2',
                )}
              />
            ))}
          </div>
        </fieldset>
        <Field label="Meaning" hint={CATEGORY[form.category][1]}>
          <Select value={form.category} onChange={(e) => set({ category: e.target.value as Stage['category'] })}>
            {Object.entries(CATEGORY)
              .filter(([key]) => isLead || !key.endsWith('QUALIFIED'))
              .map(([key, [label]]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </Select>
        </Field>
        {!isLead && (
          <Field label="Probability (%)">
            <Input
              type="number"
              min="0"
              max="100"
              value={form.probability}
              onChange={(e) => set({ probability: e.target.valueAsNumber || 0 })}
            />
          </Field>
        )}
        {isLead && (
          <>
            <Field label="Counted on the dashboard as" hint="The dashboard figure that grows when a lead gets here.">
              <Select value={form.metricKey ?? ''} onChange={(e) => set({ metricKey: e.target.value || null })}>
                <option value="">Not counted separately</option>
                <option value="contacted">Contacted</option>
                <option value="meeting">Site visit or meeting</option>
              </Select>
            </Field>
            <fieldset className="grid grid-cols-2 gap-1.5">
              <legend className="mb-1 text-[13px] font-medium">Must be filled in first</legend>
              {Object.entries(STAGE_REQUIRABLE_FIELDS).map(([f, label]) => (
                <label key={f} className="flex items-center gap-2">
                  <Checkbox
                    checked={form.requiredFields.includes(f)}
                    onCheckedChange={(on) => set({ requiredFields: toggle(form.requiredFields, f, on === true) })}
                  />{' '}
                  {label}
                </label>
              ))}
            </fieldset>
            <fieldset className="grid grid-cols-2 gap-1.5">
              <legend className="mb-1 text-[13px] font-medium">
                Next stages allowed <span className="font-normal text-muted">(none chosen means any)</span>
              </legend>
              {stages
                .filter((s) => s.id !== stage?.id)
                .map((s) => (
                  <label key={s.id} className="flex items-center gap-2">
                    <Checkbox
                      checked={form.allowedStageIds.includes(s.id)}
                      onCheckedChange={(on) =>
                        set({ allowedStageIds: toggle(form.allowedStageIds, s.id, on === true) })
                      }
                    />{' '}
                    {s.name}
                  </label>
                ))}
            </fieldset>
          </>
        )}
        <label className="flex items-center gap-2">
          <Checkbox
            checked={form.isDefault}
            disabled={stage?.isDefault}
            onCheckedChange={(v) => set({ isDefault: v === true })}
          />{' '}
          New records start here
        </label>
        <label className="flex items-start gap-3">
          <Switch checked={form.isActive} onCheckedChange={(isActive) => set({ isActive })} />
          <span>
            <span className="block font-medium">In use</span>
            <span className="text-muted">
              {used
                ? 'A disabled stage takes no new records. Records already in it stay.'
                : 'A disabled stage takes no new records.'}
            </span>
          </span>
        </label>
      </div>
    </Drawer>
  );
}

const FIELD_TYPES: Record<CustomFieldType, string> = {
  TEXT: 'Text',
  TEXTAREA: 'Long text',
  NUMBER: 'Number',
  DATE: 'Date',
  BOOLEAN: 'Yes or no',
  SELECT: 'Choice from a list',
  URL: 'Web link',
};
const RECORDS = { LEAD: 'Leads', DEAL: 'Deals', CONTACT: 'Contacts', ORGANIZATION: 'Organizations' } as const;

export function CustomFieldsPage() {
  const { data } = useApi<{ data: CustomField[] }>('/custom-fields');
  const [open, setOpen] = useState<CustomField | 'new' | null>(null);
  return (
    <>
      <SettingsHeading
        title="Custom fields"
        intro="Extra fields for leads, deals, contacts and organizations. Lead fields can also be used on lead forms."
        action={
          <Button variant="primary" onClick={() => setOpen('new')}>
            <Plus /> New field
          </Button>
        }
      />
      {!data ? (
        <SkeletonRows />
      ) : (
        <div className="grid gap-4">
          {(Object.keys(RECORDS) as (keyof typeof RECORDS)[]).map((type) => {
            const fields = data.data.filter((f) => f.recordType === type);
            return (
              <Section key={type} title={RECORDS[type]}>
                {fields.length === 0 ? (
                  <p className="px-4 py-3 text-muted">No custom fields.</p>
                ) : (
                  <ul>
                    {fields.map((f) => (
                      <li key={f.id} className="flex items-center gap-2 border-b px-4 py-2 last:border-b-0">
                        <span className={cn('font-medium', !f.isActive && 'text-muted')}>{f.label}</span>
                        <span className="text-muted">{FIELD_TYPES[f.type]}</span>
                        {f.isRequired && <Badge>Required</Badge>}
                        {!f.isActive && <Badge tone="amber">Hidden</Badge>}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="ml-auto"
                          aria-label={`Edit ${f.label}`}
                          onClick={() => setOpen(f)}
                        >
                          <Pencil />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            );
          })}
        </div>
      )}
      {open && <FieldDialog field={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  );
}
function FieldDialog({ field, onClose }: { field?: CustomField; onClose: () => void }) {
  const [form, setForm] = useState({
    recordType: field?.recordType ?? 'LEAD',
    label: field?.label ?? '',
    type: field?.type ?? ('TEXT' as CustomFieldType),
    options: field?.options.join('\n') ?? '',
    isRequired: field?.isRequired ?? false,
    isActive: field?.isActive ?? true,
  });
  const save = useAction(
    () => {
      const { recordType, type, ...rest } = form;
      const body = {
        ...rest,
        options: form.options
          .split('\n')
          .map((o) => o.trim())
          .filter(Boolean),
      };
      return field
        ? api(`/custom-fields/${field.id}`, { method: 'PATCH', body })
        : api('/custom-fields', { method: 'POST', body: { ...body, recordType, type } });
    },
    { success: 'Field saved', onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={field ? 'Edit field' : 'New field'}
      footer={
        <Button
          variant="primary"
          disabled={!form.label.trim() || (form.type === 'SELECT' && !form.options.trim()) || save.isPending}
          onClick={() => save.mutate()}
        >
          Save field
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="Label" required>
          <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Used on">
            <Select
              disabled={!!field}
              value={form.recordType}
              onChange={(e) => setForm({ ...form, recordType: e.target.value as CustomField['recordType'] })}
            >
              {Object.entries(RECORDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Type" hint={field && 'Fixed once created'}>
            <Select
              disabled={!!field}
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as CustomFieldType })}
            >
              {Object.entries(FIELD_TYPES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {form.type === 'SELECT' && (
          <Field label="Choices" hint="One per line" required>
            <Textarea value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} />
          </Field>
        )}
        <label className="flex items-center gap-2">
          <Checkbox checked={form.isRequired} onCheckedChange={(v) => setForm({ ...form, isRequired: v === true })} />{' '}
          Required
        </label>
        {field && (
          <label className="flex items-center gap-2">
            <Checkbox checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v === true })} />{' '}
            Show this field. Hidden fields keep their values.
          </label>
        )}
      </div>
    </Dialog>
  );
}

export function SourcesPage() {
  const sources = useApi<{ data: Source[] }>('/sources').data?.data;
  const campaigns = useApi<Paged<Campaign>>('/campaigns', { pageSize: 100 }).data?.data;
  const [newSource, setNewSource] = useState('');
  const [open, setOpen] = useState<Campaign | 'new' | null>(null);
  const add = useAction(() => api('/sources', { method: 'POST', body: { name: newSource } }), {
    success: 'Source added',
    onSuccess: () => setNewSource(''),
  });
  const toggle = useAction((s: Source) =>
    api(`/sources/${s.id}`, { method: 'PUT', body: { name: s.name, isActive: !s.isActive } }),
  );
  return (
    <div className="grid grid-cols-1 gap-8">
      <div>
        <SettingsHeading
          title="Lead sources"
          intro="How leads reach you. Turn off a source to remove it from menus. Leads keep it."
        />
        <Section>
          {!sources ? (
            <SkeletonRows rows={4} />
          ) : (
            <ul>
              {sources.map((s) => (
                <li key={s.id} className="flex items-center justify-between border-b px-4 py-2">
                  {s.name}
                  <Switch aria-label={`Use ${s.name}`} checked={s.isActive} onCheckedChange={() => toggle.mutate(s)} />
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (newSource.trim()) add.mutate();
            }}
          >
            <Input
              aria-label="New source"
              placeholder="New source"
              value={newSource}
              onChange={(e) => setNewSource(e.target.value)}
            />
            <Button type="submit" disabled={!newSource.trim()}>
              Add source
            </Button>
          </form>
        </Section>
      </div>
      <div>
        <SettingsHeading
          title="Campaigns"
          intro="Leads are matched to a campaign by its name or ID in the link they followed."
          action={
            <Button onClick={() => setOpen('new')}>
              <Plus /> New campaign
            </Button>
          }
        />
        <Section>
          {!campaigns ? (
            <SkeletonRows rows={4} />
          ) : campaigns.length === 0 ? (
            <EmptyState title="No campaigns yet" />
          ) : (
            <ul>
              {campaigns.map((c) => (
                <li key={c.id} className="flex items-center gap-3 border-b px-4 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="text-[13px] text-muted">
                      {titleCase(c.platform)}
                      {c.externalId && `, ID ${c.externalId}`}
                    </span>
                  </span>
                  <span className="text-muted">{c.budget !== null && money(c.budget, 'USD', true)}</span>
                  <span className="w-20 text-right">{number(c.leadCount)} leads</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => setOpen(c)}>
                    <Pencil />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      {open && <CampaignDialog campaign={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </div>
  );
}
function CampaignDialog({ campaign: c, onClose }: { campaign?: Campaign; onClose: () => void }) {
  const [form, setForm] = useState({
    name: c?.name ?? '',
    platform: c?.platform ?? 'google_ads',
    externalId: c?.externalId ?? '',
    budget: c?.budget ?? null,
  });
  const save = useAction(
    () =>
      c ? api(`/campaigns/${c.id}`, { method: 'PUT', body: form }) : api('/campaigns', { method: 'POST', body: form }),
    { success: 'Campaign saved', onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={c ? 'Edit campaign' : 'New campaign'}
      footer={
        <Button variant="primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
          Save campaign
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Platform">
          <Select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
            {[...new Set(['google_ads', 'meta_ads', 'linkedin_ads', 'other', form.platform])].map((p) => (
              <option key={p} value={p}>
                {titleCase(p)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Campaign ID" hint="From the advertising platform">
          <Input value={form.externalId} onChange={(e) => setForm({ ...form, externalId: e.target.value })} />
        </Field>
        <Field label="Budget">
          <Input
            type="number"
            min="0"
            step="0.01"
            value={form.budget ?? ''}
            onChange={(e) => setForm({ ...form, budget: e.target.value === '' ? null : e.target.valueAsNumber })}
          />
        </Field>
      </div>
    </Dialog>
  );
}
