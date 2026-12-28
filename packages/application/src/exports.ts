/** Lead, deal and report downloads. They hold exactly the rows the same person sees on screen. */
import type * as c from '@pentacrm/contracts';
import { requirePermission } from '@pentacrm/domain';
import type { Readable } from 'node:stream';
import type { z } from 'zod';
import { addAudit, dayOrNull, type Ctx } from './context';
import { customInclude, customOut } from './custom-fields';
import { dealWhere } from './deals';
import { getReport } from './insights';
import { leadWhere } from './leads';
import { writeTable, type Cell } from './tables';

type ExportQuery = z.output<typeof c.exportQuery>;
const BATCH = 500;

/** Reads page by page after the last ID, so every row is read once even while others are being added. */
async function* pages<T extends { id: string }>(
  read: (after: string | undefined) => Promise<T[]>,
  cells: (row: T) => Cell[],
) {
  let after: string | undefined;
  for (;;) {
    const rows = await read(after);
    yield rows.map(cells);
    after = rows.at(-1)?.id;
    if (rows.length < BATCH) return;
  }
}
const customColumns = async (ctx: Ctx, recordType: 'LEAD' | 'DEAL') =>
  ctx.db.customFieldDefinition.findMany({ where: { recordType, isActive: true }, orderBy: { position: 'asc' } });
const after = (id: string | undefined) => ({
  take: BATCH,
  orderBy: { id: 'desc' as const },
  ...(id ? { cursor: { id }, skip: 1 } : {}),
});

export async function exportLeads(ctx: Ctx, q: ExportQuery): Promise<Readable> {
  requirePermission(ctx.actor, 'records.export');
  const where = leadWhere(ctx, q);
  const custom = await customColumns(ctx, 'LEAD');
  await addAudit(ctx.db, ctx, 'lead.exported', null, { format: q.format, rows: await ctx.db.lead.count({ where }) });
  const include = {
    stage: true,
    owner: true,
    source: true,
    campaign: true,
    tags: { include: { tag: true } },
    touches: { where: { kind: 'LAST' as const } },
    ...customInclude,
  };
  return writeTable(
    q.format,
    [
      'Lead ID',
      'Name',
      'Email',
      'Phone',
      'Company',
      'Job title',
      'Stage',
      'Assigned to',
      'Source',
      'Campaign',
      'Ad platform',
      'Ad group',
      'Deal value',
      'Currency',
      'Expected close',
      'Follow-up date',
      'Enquiry date',
      'Tags',
      'Lost reason',
      'GCLID',
      'GBRAID',
      'WBRAID',
      'UTM source',
      'UTM medium',
      'UTM campaign',
      'UTM term',
      'UTM content',
      'Landing page',
      'Referrer',
      'Created',
      ...custom.map((f) => f.label),
    ],
    pages(
      (id) => ctx.db.lead.findMany({ where, include, ...after(id) }),
      (l) => {
        const [t] = l.touches;
        const values = customOut(l.customValues);
        return [
          `L-${String(l.number).padStart(4, '0')}`,
          l.fullName,
          l.email,
          l.phone,
          l.company,
          l.jobTitle,
          l.stage.name,
          l.owner?.name ?? null,
          l.source?.name ?? null,
          l.campaign?.name ?? null,
          l.adPlatform,
          l.adGroup,
          l.dealValue?.toNumber() ?? null,
          l.currency,
          dayOrNull(l.expectedCloseDate),
          l.followUpAt,
          l.enquiredAt,
          l.tags.map((x) => x.tag.name).join(', '),
          l.lostReason,
          t?.gclid ?? null,
          t?.gbraid ?? null,
          t?.wbraid ?? null,
          t?.utmSource ?? null,
          t?.utmMedium ?? null,
          t?.utmCampaign ?? null,
          t?.utmTerm ?? null,
          t?.utmContent ?? null,
          t?.landingPageUrl ?? null,
          t?.referrerUrl ?? null,
          l.createdAt,
          ...custom.map((f) => values[f.key] ?? null),
        ];
      },
    ),
  );
}

export async function exportDeals(ctx: Ctx, q: ExportQuery): Promise<Readable> {
  requirePermission(ctx.actor, 'records.export');
  const where = dealWhere(ctx, q);
  const custom = await customColumns(ctx, 'DEAL');
  await addAudit(ctx.db, ctx, 'deal.exported', null, { format: q.format, rows: await ctx.db.deal.count({ where }) });
  const include = { stage: true, owner: true, organization: true, contact: true, lead: true, ...customInclude };
  return writeTable(
    q.format,
    [
      'Deal ID',
      'Name',
      'Organization',
      'Contact',
      'Stage',
      'Owner',
      'Value',
      'Currency',
      'Probability %',
      'Expected close',
      'Closed',
      'Lost reason',
      'From lead',
      'Created',
      ...custom.map((f) => f.label),
    ],
    pages(
      (id) => ctx.db.deal.findMany({ where, include, ...after(id) }),
      (d) => {
        const values = customOut(d.customValues);
        return [
          `D-${String(d.number).padStart(4, '0')}`,
          d.name,
          d.organization?.name ?? null,
          d.contact?.fullName ?? null,
          d.stage.name,
          d.owner?.name ?? null,
          d.value?.toNumber() ?? null,
          d.currency,
          d.probability,
          dayOrNull(d.expectedCloseDate),
          d.closedAt,
          d.lostReason,
          d.lead ? `L-${String(d.lead.number).padStart(4, '0')}` : null,
          d.createdAt,
          ...custom.map((f) => values[f.key] ?? null),
        ];
      },
    ),
  );
}

export async function exportReport(
  ctx: Ctx,
  key: c.ReportKey,
  { format, ...range }: z.output<typeof c.reportExportQuery>,
): Promise<Readable> {
  requirePermission(ctx.actor, 'records.export');
  const report = await getReport(ctx, key, range);
  await addAudit(ctx.db, ctx, 'report.exported', null, { report: key, format });
  return writeTable(
    format,
    report.columns.map((col) => (col.type === 'money' ? `${col.label} (${report.currency})` : col.label)),
    [report.rows.map((row) => report.columns.map((col) => row[col.key] ?? null))],
  );
}
