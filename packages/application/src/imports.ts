/** Lead import: preview in the API, then row by row in the worker. */
import { LEAD_FIELDS, createLeadInput, type ImportJob as ImportJobOut, type ImportPreview } from '@pentacrm/contracts';
import type * as c from '@pentacrm/contracts';
import type { ImportJob } from '@pentacrm/database';
import {
  SYSTEM_ACTOR,
  DomainError,
  invalid,
  normalizeEmail,
  normalizePhone,
  notFound,
  requirePermission,
} from '@pentacrm/domain';
import { buffer } from 'node:stream/consumers';
import type { z } from 'zod';
import { actorForUser } from './auth';
import {
  addActivity,
  addAudit,
  addEvent,
  iso,
  isoOrNull,
  requireUser,
  settingsOf,
  type Ctx,
  type Deps,
} from './context';
import { createLeadIn, findDuplicates, updateLeadIn } from './leads';
import { cleanFileName } from './records';
import { readTable } from './tables';

const MAX_ERRORS = 200;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** Other names people use for a column. Labels and field names are matched as well. */
const ALIASES: Record<string, string> = {
  fullname: 'fullName',
  contactname: 'fullName',
  leadname: 'fullName',
  customer: 'fullName',
  emailaddress: 'email',
  mail: 'email',
  phonenumber: 'phone',
  mobile: 'phone',
  telephone: 'phone',
  companyname: 'company',
  organization: 'company',
  organisation: 'company',
  title: 'jobTitle',
  position: 'jobTitle',
  status: 'stageId',
  owner: 'ownerId',
  salesperson: 'ownerId',
  leadsource: 'sourceId',
  value: 'dealValue',
  amount: 'dealValue',
  date: 'enquiredAt',
  created: 'enquiredAt',
  notes: 'description',
  message: 'description',
  gclid: 'gclid',
  googleclickid: 'gclid',
  tag: 'tags',
};
const simple = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export async function previewImport(ctx: Ctx, file: { name: string; data: Buffer }): Promise<ImportPreview> {
  requirePermission(ctx.actor, 'records.import');
  if (file.data.length > MAX_IMPORT_BYTES) throw invalid('Import files can be up to 10 MB');
  const table = await readTable(file.data, file.name);
  const custom = await ctx.db.customFieldDefinition.findMany({ where: { recordType: 'LEAD', isActive: true } });
  const targets = new Map([
    ...Object.entries(ALIASES),
    ...[
      ...LEAD_FIELDS.filter((f) => !['tagId', 'createdAt', 'updatedAt'].includes(f.key)),
      { key: 'jobTitle', label: 'Job title' },
      { key: 'description', label: 'Description' },
      { key: 'tags', label: 'Tags' },
      ...custom.map((f) => ({ key: `cf_${f.key}`, label: f.label })),
    ].flatMap((f): [string, string][] => [
      [simple(f.key), f.key],
      [simple(f.label), f.key],
    ]),
  ]);
  const suggestedMapping: Record<string, string> = {};
  for (const column of table.columns) {
    const target = targets.get(simple(column));
    if (target && !Object.values(suggestedMapping).includes(target)) suggestedMapping[column] = target;
  }
  return {
    attachmentKey: await ctx.files.put(file.data),
    fileName: cleanFileName(file.name),
    columns: table.columns,
    rows: table.rows.slice(0, 5).map((r) => Object.fromEntries(table.columns.map((name, i) => [name, r[i] ?? '']))),
    totalRows: table.rows.length,
    suggestedMapping,
  };
}

const importOut = (j: ImportJob): ImportJobOut => ({
  id: j.id,
  fileName: j.fileName,
  status: j.status,
  totalRows: j.totalRows,
  createdRows: j.createdRows,
  updatedRows: j.updatedRows,
  skippedRows: j.skippedRows,
  failedRows: j.failedRows,
  errors: j.errors as ImportJobOut['errors'],
  createdAt: iso(j.createdAt),
  finishedAt: isoOrNull(j.finishedAt),
});

export async function startImport(ctx: Ctx, input: z.output<typeof c.importInput>): Promise<ImportJobOut> {
  requirePermission(ctx.actor, 'records.import');
  const createdById = requireUser(ctx);
  if (!Object.values(input.mapping).includes('fullName')) throw invalid('Choose which column holds the name');
  const storageKey = input.attachmentKey;
  // Keys are random and shown only to the person who uploaded. A key in use elsewhere is not an import.
  const taken =
    (await ctx.db.attachment.count({ where: { storageKey } })) +
    (await ctx.db.importJob.count({ where: { storageKey } }));
  if (taken > 0 || !/^[a-f0-9]{48}$/.test(storageKey) || !(await ctx.files.exists(storageKey)))
    throw invalid('Choose the file again');
  return ctx.db.$transaction(async (tx) => {
    const job = await tx.importJob.create({
      data: {
        fileName: cleanFileName(input.fileName),
        storageKey,
        mapping: input.mapping,
        duplicateMode: input.duplicateMode,
        createdById,
      },
    });
    await addAudit(tx, ctx, 'import.started', job.id, { mode: input.duplicateMode });
    await addEvent(tx, ctx, 'import.requested', 'import', job.id);
    return importOut(job);
  });
}

export async function getImport(ctx: Ctx, id: string): Promise<ImportJobOut> {
  requirePermission(ctx.actor, 'records.import');
  const job = await ctx.db.importJob.findFirst({ where: { id, createdById: requireUser(ctx) } });
  if (!job) throw notFound('Import');
  return importOut(job);
}

type Row = Record<string, string>;
type Names = Awaited<ReturnType<typeof loadNames>>;

async function loadNames(ctx: Ctx) {
  const [stages, owners, sources, campaigns] = await Promise.all([
    ctx.db.leadStage.findMany({ where: { isActive: true } }),
    ctx.db.user.findMany({ where: { status: 'ACTIVE' } }),
    ctx.db.leadSource.findMany(),
    ctx.db.campaign.findMany(),
  ]);
  const map = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
  return {
    stageId: map(stages),
    ownerId: new Map([...map(owners), ...owners.map((u) => [u.email, u.id] as const)]),
    sourceId: map(sources),
    campaignId: map(campaigns),
    importSource: sources.find((s) => s.key === 'import')?.id,
  };
}
const LABEL = { stageId: 'stage', ownerId: 'person', sourceId: 'source', campaignId: 'campaign' } as const;

function toDay(value: string, field: string): string {
  // 12/05/2026 means different days in different countries, so only one unambiguous form is accepted.
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(value) || Number.isNaN(Date.parse(value)))
    throw invalid(`${field}: write dates as 2026-12-31`);
  return value;
}

/** Turns the text of one row into the same input the "New lead" form sends. */
function rowInput(row: Row, names: Names): z.output<typeof createLeadInput> {
  const input: Record<string, unknown> = {};
  const customFields: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (!value) continue;
    if (key.startsWith('cf_')) customFields[key.slice(3)] = value;
    else if (key in LABEL) {
      const id = names[key as keyof typeof LABEL].get(value.toLowerCase());
      // The text itself is left out of the message, because a wrong column may hold personal data.
      if (!id) throw invalid(`There is no ${LABEL[key as keyof typeof LABEL]} with this name`);
      input[key] = id;
    } else if (key === 'dealValue') {
      const n = Number(value.replace(/[^\d.-]/g, ''));
      if (!/\d/.test(value) || !Number.isFinite(n)) throw invalid('Deal value: enter a number');
      input[key] = n;
    } else if (key === 'expectedCloseDate') input[key] = toDay(value, 'Expected close').slice(0, 10);
    else if (key === 'followUpAt' || key === 'enquiredAt')
      input[key] = new Date(toDay(value, key === 'followUpAt' ? 'Follow-up date' : 'Enquiry date')).toISOString();
    else if (key === 'tags')
      input[key] = value
        .split(/[,;]/)
        .map((t) => t.trim())
        .filter(Boolean);
    else if (key === 'gclid') input.attribution = { gclid: value };
    else input[key] = value;
  }
  const parsed = createLeadInput.safeParse({
    sourceId: names.importSource,
    ...input,
    ...(Object.keys(customFields).length > 0 ? { customFields } : {}),
  });
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const label = LEAD_FIELDS.find((f) => f.key === issue?.path[0])?.label ?? String(issue?.path[0] ?? 'Row');
    throw invalid(`${label}: ${issue?.message ?? 'not valid'}`);
  }
  return parsed.data;
}

type Outcome = 'createdRows' | 'updatedRows' | 'skippedRows';

/**
 * Runs an import. Each row is one transaction that also records the position, so a restarted worker
 * continues after the last finished row and never adds one twice.
 */
export async function runImport(deps: Deps, id: string): Promise<void> {
  const job = await deps.db.importJob.findUnique({ where: { id } });
  if (!job || job.status === 'COMPLETED' || job.status === 'FAILED') return;
  const stop = async (message: string) => {
    await deps.db.$transaction(async (tx) => {
      await tx.importJob.update({
        where: { id },
        data: { status: 'FAILED', finishedAt: new Date(), errors: [{ row: job.lastRow + 1, message }] },
      });
      await addAudit(tx, { ...deps, actor: SYSTEM_ACTOR }, 'error.import_failed', id, { message });
    });
    await deps.files.remove([job.storageKey]);
  };
  const actor = job.createdById ? await actorForUser(deps, job.createdById) : null;
  if (!actor?.permissions.has('records.import')) return stop('The person who started this can no longer import leads');
  const ctx: Ctx = { ...deps, actor };
  let table;
  try {
    table = await readTable(await buffer(deps.files.stream(job.storageKey)), job.fileName);
  } catch (error) {
    if (error instanceof DomainError) return stop(error.message);
    throw error;
  }
  await deps.db.importJob.update({ where: { id }, data: { status: 'RUNNING', totalRows: table.rows.length } });
  const mapping = Object.entries(job.mapping as Row).map(
    ([column, key]) => [table.columns.indexOf(column), key] as const,
  );
  const names = await loadNames(ctx);
  const errors = [...(job.errors as ImportJobOut['errors'])];

  for (const [index, cells] of table.rows.entries()) {
    const position = index + 1;
    if (position <= job.lastRow) continue;
    try {
      const input = rowInput(Object.fromEntries(mapping.map(([i, key]) => [key, cells[i] ?? ''])), names);
      await deps.db.$transaction(async (tx) => {
        const outcome = await importRow(ctx, tx, input, job.duplicateMode);
        await tx.importJob.update({ where: { id }, data: { lastRow: position, [outcome]: { increment: 1 } } });
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const custom = Object.entries((error.details?.customFields as Row | undefined) ?? {})[0];
      // Row 1 of the file holds the column names.
      if (errors.length < MAX_ERRORS)
        errors.push({ row: position + 1, message: custom ? `${custom[0]}: ${custom[1]}` : error.message });
      await deps.db.importJob.update({
        where: { id },
        data: { lastRow: position, failedRows: { increment: 1 }, errors },
      });
    }
  }
  await deps.db.importJob.update({ where: { id }, data: { status: 'COMPLETED', finishedAt: new Date() } });
  await deps.files.remove([job.storageKey]);
}

async function importRow(
  ctx: Ctx,
  tx: Parameters<typeof createLeadIn>[0],
  input: z.output<typeof createLeadInput>,
  mode: string,
): Promise<Outcome> {
  const { defaultCountry } = await settingsOf(tx);
  const identity = {
    emailNormalized: normalizeEmail(input.email),
    phoneNormalized: normalizePhone(input.phone, defaultCountry),
  };
  if (mode !== 'create') {
    const [match] = await findDuplicates(tx, identity);
    if (match && mode === 'skip') return 'skippedRows';
    if (match) {
      const { lead } = match;
      const blanks = Object.fromEntries(
        (
          [
            'email',
            'phone',
            'company',
            'jobTitle',
            'dealValue',
            'expectedCloseDate',
            'followUpAt',
            'description',
          ] as const
        )
          .filter((k) => lead[k] === null && input[k] !== null && input[k] !== undefined)
          .map((k) => [k, input[k]]),
      );
      if (Object.keys(blanks).length === 0) return 'skippedRows';
      await updateLeadIn(tx, ctx, lead.id, blanks);
      await addActivity(tx, ctx, { type: 'lead.updated', summary: 'filled in blanks from a file', leadId: lead.id });
      return 'updatedRows';
    }
  }
  await createLeadIn(tx, ctx, input, { onDuplicate: 'flag', activity: 'imported this lead from a file' });
  return 'createdRows';
}
