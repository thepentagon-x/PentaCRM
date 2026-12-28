/** Spreadsheets in and out. CSV only: reading and writing Excel files needs the real server. */
import * as c from '@pentacrm/contracts';
import { DomainError, invalid } from '@pentacrm/domain/errors';
import type { z } from 'zod';
import { find, ref } from './records';
import type { Db } from './store';
import { createLead, newId, now, sameLeads, updateLead, type Act } from './work';

type Cell = string | number | boolean | null;
/** Text that a spreadsheet would run as a formula gets a leading quote mark, as in the product. */
function cell(value: Cell): string {
  const text = String(value ?? '');
  const isRisky = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d\s().-]+$/.test(text);
  const safe = isRisky ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
/** The byte order mark makes Excel read the file as UTF-8. */
const csv = (rows: Cell[][]) => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

export const reportCsv = ({ columns, rows }: c.Report) =>
  csv([columns.map((x) => x.label), ...rows.map((r) => columns.map((x) => r[x.key] ?? null))]);

export function leadsCsv(db: Db, leads: Db['leads']): string {
  const custom = db.customFields.filter((f) => f.recordType === 'LEAD' && f.isActive);
  const TOUCH = {
    GCLID: 'gclid',
    GBRAID: 'gbraid',
    WBRAID: 'wbraid',
    'UTM source': 'utmSource',
    'UTM medium': 'utmMedium',
    'UTM campaign': 'utmCampaign',
    'UTM term': 'utmTerm',
    'UTM content': 'utmContent',
    'Landing page': 'landingPageUrl',
    Referrer: 'referrerUrl',
  } as const;
  const names =
    'Lead ID,Name,Email,Phone,Company,Job title,Stage,Assigned to,Source,Campaign,Ad platform,Ad group,Deal value,Currency,Expected close,Follow-up date,Enquiry date,Tags,Lost reason';
  return csv([
    [...names.split(','), ...Object.keys(TOUCH), 'Created', ...custom.map((f) => f.label)],
    ...leads.map((l): Cell[] => {
      const last = l.touches.find((t) => t.kind === 'LAST');
      return [
        `L-${String(l.number).padStart(4, '0')}`,
        l.fullName,
        l.email,
        l.phone,
        l.company,
        l.jobTitle,
        find(db.leadStages, l.stageId, 'Stage').name,
        ref(db.users, l.ownerId)?.name ?? null,
        ref(db.sources, l.sourceId)?.name ?? null,
        ref(db.campaigns, l.campaignId)?.name ?? null,
        l.adPlatform,
        l.adGroup,
        l.dealValue,
        l.currency,
        l.expectedCloseDate,
        l.followUpAt,
        l.enquiredAt,
        db.tags
          .filter((t) => l.tagIds.includes(t.id))
          .map((t) => t.name)
          .join(', '),
        l.lostReason,
        ...Object.values(TOUCH).map((k) => last?.[k] ?? null),
        l.createdAt,
        ...custom.map((f) => l.customFields[f.key] ?? null),
      ];
    }),
  ]);
}
export function dealsCsv(db: Db, deals: Db['deals']): string {
  const names =
    'Deal ID,Name,Organization,Contact,Lead,Stage,Owner,Value,Currency,Probability,Expected close,Lost reason,Closed,Created';
  return csv([
    names.split(','),
    ...deals.map((d): Cell[] => [
      `D-${String(d.number).padStart(4, '0')}`,
      d.name,
      ref(db.organizations, d.organizationId)?.name ?? null,
      db.contacts.find((x) => x.id === d.contactId)?.fullName ?? null,
      db.leads.find((l) => l.id === d.leadId)?.fullName ?? null,
      find(db.dealStages, d.stageId, 'Stage').name,
      ref(db.users, d.ownerId)?.name ?? null,
      d.value,
      d.currency,
      d.probability,
      d.expectedCloseDate,
      d.lostReason,
      d.closedAt,
      d.createdAt,
    ]),
  ]);
}

// ───────────── Import ─────────────

const MAX_ROWS = 2000;
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  // A cell in quotes, or plain text, and what ends it.
  const part = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;
  const source = text.replace(/^\uFEFF/, '');
  while (part.lastIndex <= source.length) {
    const start = part.lastIndex;
    const found = part.exec(source);
    if (!found) throw invalid('This file could not be read. Save it again as CSV and retry.');
    row.push((found[1]?.replaceAll('""', '"') ?? found[2] ?? '').trim());
    if (found[3] === ',') continue;
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (found[3] === '' || part.lastIndex === start) break;
  }
  return rows;
}

interface Table {
  columns: string[];
  rows: string[][];
}
/** Files being imported, until the page is loaded again. */
const uploads = new Map<string, Table>();
const ALIASES: Record<string, string> = {
  name: 'fullName',
  emailaddress: 'email',
  mail: 'email',
  phonenumber: 'phone',
  mobile: 'phone',
  companyname: 'company',
  organization: 'company',
  title: 'jobTitle',
  owner: 'ownerId',
  salesperson: 'ownerId',
  value: 'dealValue',
  amount: 'dealValue',
  notes: 'description',
  message: 'description',
  gclid: 'gclid',
  jobtitle: 'jobTitle',
  description: 'description',
  tags: 'tags',
};
const simple = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function previewImport(db: Db, file: { name: string; bytes: Uint8Array }): c.ImportPreview {
  if (!/\.csv$/i.test(file.name))
    throw invalid('The showcase reads CSV files only. The product also reads Excel files.');
  const [names, ...rows] = parseCsv(new TextDecoder().decode(file.bytes));
  if (!names || rows.length === 0) throw invalid('This file needs a row of column names and at least one row below it');
  if (rows.length > MAX_ROWS)
    throw invalid(`The showcase reads up to ${MAX_ROWS} rows. The product reads larger files.`);
  const columns = names.map((n, i) => (n && names.indexOf(n) === i ? n : `${n || 'Column'} (${i + 1})`));
  const targets = new Map([
    ...Object.entries(ALIASES),
    ...c.LEAD_FIELDS.filter((f) => !['tagId', 'createdAt', 'updatedAt'].includes(f.key)).flatMap((f) => [
      [simple(f.key), f.key] as const,
      [simple(f.label), f.key] as const,
    ]),
    ...db.customFields
      .filter((f) => f.recordType === 'LEAD' && f.isActive)
      .map((f) => [simple(f.label), `cf_${f.key}`] as const),
  ]);
  const suggestedMapping: Record<string, string> = {};
  for (const column of columns) {
    const target = targets.get(simple(column));
    if (target && !Object.values(suggestedMapping).includes(target)) suggestedMapping[column] = target;
  }
  const attachmentKey = newId();
  uploads.set(attachmentKey, { columns, rows });
  return {
    attachmentKey,
    fileName: file.name,
    columns,
    rows: rows.slice(0, 5).map((r) => Object.fromEntries(columns.map((n, i) => [n, r[i] ?? '']))),
    totalRows: rows.length,
    suggestedMapping,
  };
}

const LABEL = { stageId: 'stage', ownerId: 'person', sourceId: 'source', campaignId: 'campaign' } as const;
function rowInput(db: Db, row: [string, string][]) {
  const lists = {
    stageId: db.leadStages.filter((s) => s.isActive),
    ownerId: db.users.filter((u) => u.status === 'ACTIVE'),
    sourceId: db.sources,
    campaignId: db.campaigns,
  };
  const input: Record<string, unknown> = { sourceId: db.sources.find((s) => s.key === 'import')?.id };
  const customFields: Record<string, string> = {};
  for (const [key, value] of row) {
    if (!value) continue;
    if (key.startsWith('cf_')) customFields[key.slice(3)] = value;
    else if (key in LABEL) {
      const kind = key as keyof typeof LABEL;
      const found = lists[kind].find((r) => r.name.toLowerCase() === value.toLowerCase());
      if (!found) throw invalid(`There is no ${LABEL[kind]} with this name`);
      input[key] = found.id;
    } else if (key === 'dealValue') {
      const n = Number(value.replace(/[^\d.-]/g, ''));
      if (!/\d/.test(value) || !Number.isFinite(n)) throw invalid('Deal value: enter a number');
      input[key] = n;
    } else if (key === 'expectedCloseDate' || key === 'followUpAt' || key === 'enquiredAt') {
      if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(value) || Number.isNaN(Date.parse(value)))
        throw invalid('Write dates as 2026-12-31');
      input[key] = key === 'expectedCloseDate' ? value.slice(0, 10) : new Date(value).toISOString();
    } else if (key === 'tags')
      input[key] = value
        .split(/[,;]/)
        .map((t) => t.trim())
        .filter(Boolean);
    else if (key === 'gclid') input.attribution = { gclid: value };
    else input[key] = value;
  }
  const parsed = c.createLeadInput.safeParse({ ...input, customFields });
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  const label = c.LEAD_FIELDS.find((f) => f.key === issue?.path[0])?.label ?? String(issue?.path[0] ?? 'Row');
  throw invalid(`${label}: ${issue?.message ?? 'not valid'}`);
}

/** Runs at once, while the product does it in the background. */
export function runImport(x: Act, input: z.output<typeof c.importInput>): c.ImportJob {
  const { db } = x;
  if (!Object.values(input.mapping).includes('fullName')) throw invalid('Choose which column holds the name');
  const table = uploads.get(input.attachmentKey);
  if (!table) throw invalid('Choose the file again');
  const job: c.ImportJob = {
    id: newId(),
    fileName: input.fileName,
    status: 'COMPLETED',
    totalRows: table.rows.length,
    createdRows: 0,
    updatedRows: 0,
    skippedRows: 0,
    failedRows: 0,
    errors: [],
    createdAt: now(),
    finishedAt: now(),
  };
  const mapping = Object.entries(input.mapping).map(([column, key]) => [table.columns.indexOf(column), key] as const);
  for (const [i, cells] of table.rows.entries()) {
    try {
      const lead = rowInput(
        db,
        mapping.map(([at, key]) => [key, cells[at] ?? '']),
      );
      const existing = input.duplicateMode === 'create' ? undefined : sameLeads(x, lead)[0]?.lead;
      if (!existing) {
        createLead(x, lead, { flagDuplicates: true, activity: 'imported this lead from a file' });
        job.createdRows++;
        continue;
      }
      const FILL = [
        'email',
        'phone',
        'company',
        'jobTitle',
        'dealValue',
        'expectedCloseDate',
        'followUpAt',
        'description',
      ] as const;
      const blanks = FILL.filter((k) => existing[k] === null && lead[k]).map((k) => [k, lead[k]]);
      if (input.duplicateMode === 'skip' || blanks.length === 0) job.skippedRows++;
      else {
        updateLead(x, existing.id, Object.fromEntries(blanks));
        job.updatedRows++;
      }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      job.failedRows++;
      job.errors.push({ row: i + 2, message: error.message });
    }
  }
  uploads.delete(input.attachmentKey);
  db.imports.unshift(job);
  return job;
}
