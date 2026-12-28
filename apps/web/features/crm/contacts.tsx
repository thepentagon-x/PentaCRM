'use client';
import {
  CONTACT_FIELDS,
  ORGANIZATION_FIELDS,
  type Contact,
  type ContactListItem,
  type DealListItem,
  type LeadListItem,
  type Organization,
  type OrganizationListItem,
  type Paged,
} from '@pentacrm/contracts';
import {
  Badge,
  Button,
  Confirm,
  Drawer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Section,
  Select,
  SkeletonRows,
  StageBadge,
  Textarea,
} from '@pentacrm/ui';
import {
  Archive,
  ArchiveRestore,
  Building2,
  Contact as ContactIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { DataTable, NoMatches, type Column } from '@/components/data-table';
import { Details, RecordLayout } from '@/components/details';
import { FilterButton } from '@/components/filter-builder';
import { PageHeader } from '@/components/page';
import { SearchBox } from '@/components/view-tools';
import { RecordTabs } from '@/features/records/tabs';
import { useAction, useApi, useCan } from '@/hooks/use-api';
import { useListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api';
import { money, relative } from '@/lib/format';
import { CustomFieldInputs, showCustomValue, useCustomFields, type CustomValues } from './custom-fields';
import { OrganizationPicker } from './pickers';

type Kind = 'contacts' | 'organizations';
const SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];

const contactColumns: Column<ContactListItem>[] = [
  { key: 'fullName', label: 'Name', sort: 'fullName', cell: (c) => c.fullName },
  { key: 'jobTitle', label: 'Job title', cell: (c) => c.jobTitle ?? '–' },
  { key: 'organization', label: 'Organization', cell: (c) => c.organization?.name ?? '–' },
  { key: 'email', label: 'Email', cell: (c) => c.email ?? '–' },
  { key: 'phone', label: 'Phone', cell: (c) => c.phone ?? '–' },
  { key: 'leadCount', label: 'Leads', align: 'right', cell: (c) => c.leadCount },
  { key: 'dealCount', label: 'Deals', align: 'right', cell: (c) => c.dealCount },
  { key: 'updatedAt', label: 'Updated', sort: 'updatedAt', cell: (c) => relative(c.updatedAt) },
];
const organizationColumns: Column<OrganizationListItem>[] = [
  { key: 'name', label: 'Name', sort: 'name', cell: (o) => o.name },
  { key: 'industry', label: 'Industry', cell: (o) => o.industry ?? '–' },
  { key: 'location', label: 'Location', cell: (o) => o.location ?? '–' },
  { key: 'companySize', label: 'Size', cell: (o) => o.companySize ?? '–' },
  { key: 'contactCount', label: 'Contacts', align: 'right', cell: (o) => o.contactCount },
  { key: 'leadCount', label: 'Leads', align: 'right', cell: (o) => o.leadCount },
  { key: 'dealCount', label: 'Deals', align: 'right', cell: (o) => o.dealCount },
  { key: 'updatedAt', label: 'Updated', sort: 'updatedAt', cell: (o) => relative(o.updatedAt) },
];

export const ContactsPage = () => <DirectoryPage kind="contacts" columns={contactColumns} />;
export const OrganizationsPage = () => <DirectoryPage kind="organizations" columns={organizationColumns} />;

function DirectoryPage<T extends { id: string }>({ kind, columns }: { kind: Kind; columns: Column<T>[] }) {
  const isContacts = kind === 'contacts';
  const state = useListState(isContacts ? 'fullName' : 'name');
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const list = useApi<Paged<T>>(`/${kind}`, state.query);
  const Icon = isContacts ? ContactIcon : Building2;
  return (
    <>
      <PageHeader
        title={`${state.archived ? 'Archived ' : ''}${isContacts ? 'contacts' : 'organizations'}`.replace(/^./, (c) =>
          c.toUpperCase(),
        )}
      >
        <Button variant="ghost" onClick={() => state.set({ archived: state.archived ? null : 'true' })}>
          {state.archived ? 'Show active' : 'Show archived'}
        </Button>
        {can('records.write') && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus /> {isContacts ? 'New contact' : 'New organization'}
          </Button>
        )}
      </PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 md:px-6">
        <SearchBox label={`Search ${kind}`} value={state.search} onChange={(search) => state.set({ search })} />
        <FilterButton
          value={state.filter}
          fields={isContacts ? CONTACT_FIELDS : ORGANIZATION_FIELDS}
          onChange={state.setFilter}
        />
      </div>
      <DataTable
        label={isContacts ? 'Contacts' : 'Organizations'}
        rows={list.data?.data}
        error={list.error}
        onRetry={() => void list.refetch()}
        columns={columns}
        href={(r) => `/${kind}/${r.id}`}
        sort={state.sort}
        onSort={(sort) => state.set({ sort })}
        empty={
          state.search || state.filter.conditions.length ? (
            <NoMatches onClear={() => state.set({ search: null, filter: null })} />
          ) : (
            <EmptyState icon={<Icon />} title={`No ${state.archived ? 'archived ' : ''}${kind} yet`}>
              {isContacts
                ? 'Contacts are added when you create a deal from a lead, or by hand.'
                : 'Group the contacts, leads and deals that belong to one company.'}
            </EmptyState>
          )
        }
        paging={list.data && { ...list.data, onPage: state.setPage }}
      />
      {creating &&
        (isContacts ? (
          <ContactDrawer onClose={() => setCreating(false)} />
        ) : (
          <OrganizationDrawer onClose={() => setCreating(false)} />
        ))}
    </>
  );
}

function ContactDrawer({ contact, onClose }: { contact?: Contact; onClose: () => void }) {
  const [form, setForm] = useState({
    fullName: contact?.fullName ?? '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    jobTitle: contact?.jobTitle ?? '',
    organizationId: contact?.organization?.id ?? null,
  });
  return (
    <DirectoryDrawer
      kind="contacts"
      record={contact}
      name={form.fullName}
      body={form}
      custom={contact?.customFields}
      onClose={onClose}
    >
      <TextField
        label="Full name"
        required
        wide
        value={form.fullName}
        onChange={(fullName) => setForm({ ...form, fullName })}
      />
      <TextField label="Email" type="email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
      <TextField label="Phone" type="tel" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} />
      <TextField label="Job title" value={form.jobTitle} onChange={(jobTitle) => setForm({ ...form, jobTitle })} />
      <OrganizationPicker
        value={form.organizationId}
        onChange={(organizationId) => setForm({ ...form, organizationId })}
      />
    </DirectoryDrawer>
  );
}
function OrganizationDrawer({ organization: o, onClose }: { organization?: Organization; onClose: () => void }) {
  const [form, setForm] = useState({
    name: o?.name ?? '',
    website: o?.website ?? '',
    industry: o?.industry ?? '',
    location: o?.location ?? '',
    companySize: o?.companySize ?? '',
    address: o?.address ?? '',
    description: o?.description ?? '',
  });
  return (
    <DirectoryDrawer
      kind="organizations"
      record={o}
      name={form.name}
      body={form}
      custom={o?.customFields}
      onClose={onClose}
    >
      <TextField label="Name" required wide value={form.name} onChange={(name) => setForm({ ...form, name })} />
      <TextField
        label="Website"
        type="url"
        hint="Starts with https://"
        value={form.website}
        onChange={(website) => setForm({ ...form, website })}
      />
      <TextField label="Industry" value={form.industry} onChange={(industry) => setForm({ ...form, industry })} />
      <TextField label="Location" value={form.location} onChange={(location) => setForm({ ...form, location })} />
      <Field label="Company size">
        <Select value={form.companySize} onChange={(e) => setForm({ ...form, companySize: e.target.value })}>
          <option value="">Unknown</option>
          {SIZES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
      </Field>
      <TextField label="Address" wide value={form.address} onChange={(address) => setForm({ ...form, address })} />
      <Field label="Notes" className="sm:col-span-2">
        <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
    </DirectoryDrawer>
  );
}
function TextField(p: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  wide?: boolean;
  hint?: string;
}) {
  return (
    <Field label={p.label} required={p.required} hint={p.hint} className={p.wide ? 'sm:col-span-2' : undefined}>
      <Input type={p.type ?? 'text'} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </Field>
  );
}
function DirectoryDrawer(p: {
  kind: Kind;
  record?: { id: string };
  name: string;
  body: object;
  custom?: CustomValues;
  onClose: () => void;
  children: ReactNode;
}) {
  const router = useRouter();
  const one = p.kind === 'contacts' ? 'contact' : 'organization';
  const [custom, setCustom] = useState<CustomValues>(p.custom ?? {});
  const save = useAction(
    () => {
      const body = { ...p.body, customFields: custom };
      return p.record
        ? api<{ id: string }>(`/${p.kind}/${p.record.id}`, { method: 'PATCH', body })
        : api<{ id: string }>(`/${p.kind}`, { method: 'POST', body });
    },
    {
      success: p.record ? 'Changes saved' : one === 'contact' ? 'Contact added' : 'Organization added',
      onSuccess: (r) => {
        p.onClose();
        if (!p.record) router.push(`/${p.kind}/${r.id}`);
      },
    },
  );
  return (
    <Drawer
      open
      onOpenChange={p.onClose}
      title={`${p.record ? 'Edit' : 'New'} ${one}`}
      footer={
        <>
          <Button onClick={p.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!p.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {p.record ? `Save ${one}` : `Add ${one}`}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {p.children}
        <CustomFieldInputs
          recordType={p.kind === 'contacts' ? 'CONTACT' : 'ORGANIZATION'}
          values={custom}
          onChange={setCustom}
          errors={save.error?.details?.customFields as Record<string, string> | undefined}
        />
      </div>
    </Drawer>
  );
}

function RecordActions({
  kind,
  id,
  name,
  archived,
  onEdit,
}: {
  kind: Kind;
  id: string;
  name: string;
  archived: boolean;
  onEdit: () => void;
}) {
  const router = useRouter();
  const can = useCan();
  const [deleting, setDeleting] = useState(false);
  const one = kind === 'contacts' ? 'contact' : 'organization';
  const archive = useAction(() => api(`/${kind}/${id}/${archived ? 'restore' : 'archive'}`, { method: 'POST' }), {
    success: archived ? 'Restored' : 'Archived',
  });
  const remove = useAction(() => api(`/${kind}/${id}`, { method: 'DELETE' }), {
    success: 'Deleted',
    onSuccess: () => router.replace(`/${kind}`),
  });
  return (
    <>
      {can('records.write') && !archived && (
        <Button onClick={onEdit}>
          <Pencil /> Edit
        </Button>
      )}
      {(can('records.archive') || can('records.delete')) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" aria-label={`More actions for this ${one}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {can('records.archive') && (
              <DropdownMenuItem onSelect={() => archive.mutate()}>
                {archived ? <ArchiveRestore /> : <Archive />} {archived ? 'Restore' : 'Archive'} {one}
              </DropdownMenuItem>
            )}
            {can('records.delete') && (
              <DropdownMenuItem danger onSelect={() => setDeleting(true)}>
                <Trash2 /> Delete {one}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${name}?`}
        description="Linked leads and deals are kept, but lose this link. This cannot be undone."
        action={`Delete ${one}`}
        danger
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function Linked({ leads, deals }: { leads: LeadListItem[]; deals: DealListItem[] }) {
  return (
    <>
      <LinkList
        title="Leads"
        rows={leads.map((l) => ({
          id: l.id,
          href: `/leads/${l.id}`,
          name: l.fullName,
          end: <StageBadge stage={l.stage} />,
        }))}
      />
      <LinkList
        title="Deals"
        rows={deals.map((d) => ({
          id: d.id,
          href: `/deals/${d.id}`,
          name: d.name,
          end: (
            <>
              <span className="text-muted">{money(d.value, d.currency, true)}</span> <StageBadge stage={d.stage} />
            </>
          ),
        }))}
      />
    </>
  );
}
function LinkList({
  title,
  rows,
}: {
  title: string;
  rows: { id: string; href: string; name: string; end?: ReactNode }[];
}) {
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-muted">None that you can see.</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.id} className="border-b last:border-b-0">
              <Link href={r.href} className="flex items-center justify-between gap-2 px-4 py-2 hover:bg-shell">
                <span className="truncate">{r.name}</span>
                <span className="flex shrink-0 items-center gap-2">{r.end}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ContactDetail({ id }: { id: string }) {
  const { data: c, error, refetch } = useApi<Contact>(`/contacts/${id}`);
  const customFields = useCustomFields('CONTACT');
  const [editing, setEditing] = useState(false);
  if (error && !c) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!c) return <SkeletonRows rows={10} />;
  return (
    <>
      <PageHeader title={c.fullName} meta={c.archivedAt && <Badge tone="amber">Archived</Badge>}>
        <RecordActions
          kind="contacts"
          id={id}
          name={c.fullName}
          archived={!!c.archivedAt}
          onEdit={() => setEditing(true)}
        />
      </PageHeader>
      <RecordLayout
        side={
          <>
            <Section title="Details">
              <Details
                rows={[
                  ['Job title', c.jobTitle],
                  [
                    'Organization',
                    c.organization && (
                      <Link
                        key="o"
                        href={`/organizations/${c.organization.id}`}
                        className="text-accent hover:underline"
                      >
                        {c.organization.name}
                      </Link>
                    ),
                  ],
                  [
                    'Email',
                    c.email && (
                      <a key="e" href={`mailto:${c.email}`} className="text-accent hover:underline">
                        {c.email}
                      </a>
                    ),
                  ],
                  [
                    'Phone',
                    c.phone && (
                      <a key="p" href={`tel:${c.phone}`} className="text-accent hover:underline">
                        {c.phone}
                      </a>
                    ),
                  ],
                  ...customFields.map((f): [string, ReactNode] => [f.label, showCustomValue(f, c.customFields[f.key])]),
                ]}
              />
            </Section>
            <Linked leads={c.leads} deals={c.deals} />
          </>
        }
      >
        <RecordTabs
          tabs={['activity', 'emails', 'notes', 'calls', 'files']}
          parent={{ contactId: id }}
          email={c.email}
          phone={c.phone}
        />
      </RecordLayout>
      {editing && <ContactDrawer contact={c} onClose={() => setEditing(false)} />}
    </>
  );
}

export function OrganizationDetail({ id }: { id: string }) {
  const { data: o, error, refetch } = useApi<Organization>(`/organizations/${id}`);
  const customFields = useCustomFields('ORGANIZATION');
  const [editing, setEditing] = useState(false);
  if (error && !o) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!o) return <SkeletonRows rows={10} />;
  return (
    <>
      <PageHeader title={o.name} meta={o.archivedAt && <Badge tone="amber">Archived</Badge>}>
        <RecordActions
          kind="organizations"
          id={id}
          name={o.name}
          archived={!!o.archivedAt}
          onEdit={() => setEditing(true)}
        />
      </PageHeader>
      <RecordLayout
        side={
          <>
            <Section title="Details">
              <Details
                rows={[
                  [
                    'Website',
                    o.website && (
                      <a
                        key="w"
                        href={o.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent hover:underline"
                      >
                        {o.website.replace(/^https?:\/\//, '')}
                      </a>
                    ),
                  ],
                  ['Industry', o.industry],
                  ['Location', o.location],
                  ['Address', o.address],
                  ['Company size', o.companySize],
                  ...customFields.map((f): [string, ReactNode] => [f.label, showCustomValue(f, o.customFields[f.key])]),
                ]}
              />
              {o.description && <p className="border-t px-4 py-3 break-words whitespace-pre-wrap">{o.description}</p>}
            </Section>
            <LinkList
              title="Contacts"
              rows={o.contacts.map((c) => ({
                id: c.id,
                href: `/contacts/${c.id}`,
                name: c.fullName,
                end: <span className="text-muted">{c.jobTitle}</span>,
              }))}
            />
            <Linked leads={o.leads} deals={o.deals} />
          </>
        }
      >
        <RecordTabs tabs={['activity', 'notes', 'files']} parent={{ organizationId: id }} />
      </RecordLayout>
      {editing && <OrganizationDrawer organization={o} onClose={() => setEditing(false)} />}
    </>
  );
}
