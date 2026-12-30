import type { CustomField, LeadListItem, StageSummary } from '@pentacrm/contracts';
import { Avatar, Badge, StageBadge, StageRail, asTone } from '@pentacrm/ui';
import type { Column } from '@/components/data-table';
import { AiLabelBadge } from '@/features/ai/label';
import { showCustomValue } from '@/features/crm/custom-fields';
import { date, dateTime, money, relative } from '@/lib/format';

export const Person = ({ name }: { name: string | undefined }) =>
  name ? (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <Avatar name={name} size="sm" />
      <span className="truncate">{name}</span>
    </span>
  ) : (
    <span className="text-muted">Nobody</span>
  );

export const FollowUp = ({ at }: { at: string | null }) =>
  at ? (
    <span className={new Date(at) < new Date() ? 'font-medium text-danger' : undefined}>
      {new Date(at) < new Date() ? `Overdue, ${relative(at)}` : relative(at)}
    </span>
  ) : (
    '–'
  );

export function leadColumns(stages: StageSummary[], customFields: CustomField[]): Column<LeadListItem>[] {
  return [
    { key: 'fullName', label: 'Name', sort: 'fullName', cell: (l) => l.fullName },
    { key: 'company', label: 'Company', sort: 'company', cell: (l) => l.company ?? '–' },
    {
      key: 'stage',
      label: 'Stage',
      cell: (l) => (
        <span className="inline-flex items-center gap-2.5">
          <StageRail stages={stages} current={l.stage} className="hidden lg:inline-flex" />
          <StageBadge stage={l.stage} />
        </span>
      ),
    },
    { key: 'owner', label: 'Assigned to', cell: (l) => <Person name={l.owner?.name} /> },
    {
      key: 'dealValue',
      label: 'Value',
      sort: 'dealValue',
      align: 'right',
      cell: (l) => money(l.dealValue, l.currency),
    },
    { key: 'source', label: 'Source', cell: (l) => l.source?.name ?? '–' },
    { key: 'followUpAt', label: 'Follow-up', sort: 'followUpAt', cell: (l) => <FollowUp at={l.followUpAt} /> },
    { key: 'createdAt', label: 'Created', sort: 'createdAt', cell: (l) => relative(l.createdAt) },
    { key: 'number', label: 'ID', optional: true, cell: (l) => `L-${String(l.number).padStart(4, '0')}` },
    { key: 'aiLabel', label: 'AI label', optional: true, cell: (l) => <AiLabelBadge label={l.aiLabel} /> },
    { key: 'email', label: 'Email', optional: true, cell: (l) => l.email ?? '–' },
    { key: 'phone', label: 'Phone', optional: true, cell: (l) => l.phone ?? '–' },
    { key: 'campaign', label: 'Campaign', optional: true, cell: (l) => l.campaign?.name ?? '–' },
    { key: 'enquiredAt', label: 'Enquired', sort: 'enquiredAt', optional: true, cell: (l) => dateTime(l.enquiredAt) },
    {
      key: 'expectedCloseDate',
      label: 'Expected close',
      sort: 'expectedCloseDate',
      optional: true,
      cell: (l) => date(l.expectedCloseDate),
    },
    {
      key: 'tags',
      label: 'Tags',
      optional: true,
      cell: (l) => (
        <span className="inline-flex gap-1">
          {l.tags.map((t) => (
            <Badge key={t.id} tone={asTone(t.color)}>
              {t.name}
            </Badge>
          ))}
        </span>
      ),
    },
    ...customFields.map((f): Column<LeadListItem> => ({
      key: `cf_${f.key}`,
      label: f.label,
      optional: true,
      cell: (l) => showCustomValue(f, l.customFields[f.key]),
    })),
  ];
}
/** Lets a saved list group by anything with a small set of values. */
export const LEAD_GROUPS: Record<string, { label: string; of: (l: LeadListItem) => string }> = {
  stage: { label: 'Stage', of: (l) => l.stage.name },
  owner: { label: 'Assigned to', of: (l) => l.owner?.name ?? 'Nobody' },
  source: { label: 'Source', of: (l) => l.source?.name ?? 'No source' },
  campaign: { label: 'Campaign', of: (l) => l.campaign?.name ?? 'No campaign' },
};
