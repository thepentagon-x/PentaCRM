/** Changes to records, by the rules of packages/domain and in the order of packages/application. */
import * as c from '@pentacrm/contracts';
import { DomainError, conflict, invalid, notFound } from '@pentacrm/domain/errors';
import { duplicateReasons, normalizeEmail, normalizePhone } from '@pentacrm/domain/identity';
import { assertStageChange, enterStage, type Milestone } from '@pentacrm/domain/stages';
import type { z } from 'zod';
import { matches } from './query';
import { find } from './records';
import type { ContactRow, ConversionRow, Db, DealRow, LeadRow, Links, TaskRow } from './store';

/** Who makes the change: the visitor, or an automation. */
export interface Act {
  db: Db;
  userId: string | null;
  via?: string;
  depth: number;
}
type LeadInput = z.output<typeof c.createLeadInput>;
type LeadPatch = z.output<typeof c.updateLeadInput>;
type Move = z.output<typeof c.moveInput>;

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
export const stamp = () => ({ id: newId(), createdAt: now(), updatedAt: now() });
/** Fields that were left out keep their value. */
export const given = <T extends object>(input: T) =>
  Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<T>;
const time = (value: string | null | undefined) => (value ? new Date(value).toISOString() : (value ?? null));
const NO_LINKS: Links = { leadId: null, dealId: null, contactId: null, organizationId: null };
export const links = (from: Partial<Record<keyof Links, string | null>>): Links => ({
  leadId: from.leadId ?? null,
  dealId: from.dealId ?? null,
  contactId: from.contactId ?? null,
  organizationId: from.organizationId ?? null,
});

/** Integrations are simulated here, so a connected one is always a demo. */
export const isConnected = (db: Db, key: string) =>
  db.connectors.some((k) => k.key === key && k.connection?.status === 'DEMO');

export function log(
  x: Act,
  type: string,
  summary: string,
  parent: Partial<Links>,
  more: { detail?: string | null; refId?: string; isPrivate?: boolean } = {},
) {
  x.db.activities.unshift({
    ...NO_LINKS,
    ...parent,
    id: newId(),
    type,
    summary,
    data: {
      ...(more.detail ? { detail: more.detail.slice(0, 500) } : {}),
      ...(more.refId ? { refId: more.refId } : {}),
      ...(x.via ? { via: x.via } : {}),
    },
    actorId: x.userId,
    isPrivate: more.isPrivate ?? false,
    occurredAt: now(),
  });
}
export function audit(x: Act, action: string, entityId: string | null, changes: Record<string, unknown> = {}) {
  x.db.audit.unshift({
    id: newId(),
    actorId: x.userId,
    action,
    entityType: action.split('.')[0] ?? action,
    entityId,
    changes: { ...changes, ...(x.via ? { via: x.via } : {}) },
    createdAt: now(),
  });
}
/** Nobody is told about what they did themselves. Only the visitor's own notifications can be seen. */
export function notify(x: Act, userId: string | null, type: string, title: string, link: string, body?: string | null) {
  if (!userId || userId === x.userId) return;
  x.db.notifications.unshift({
    id: newId(),
    userId,
    type,
    title,
    body: body ?? null,
    link,
    readAt: null,
    createdAt: now(),
  });
}

export function saveCustom(
  x: Act,
  recordType: c.CustomField['recordType'],
  row: { customFields?: Record<string, string | number | boolean | null> },
  input: Record<string, string | number | boolean | null> | undefined,
  isNew: boolean,
) {
  const errors: Record<string, string> = {};
  const fields = x.db.customFields.filter((f) => f.recordType === recordType && f.isActive);
  const values = { ...row.customFields };
  for (const key of Object.keys(input ?? {}))
    if (!fields.some((f) => f.key === key)) errors[key] = 'This field does not exist';
  for (const f of fields) {
    const has = !!input && Object.hasOwn(input, f.key);
    if (!has && !isNew) continue;
    const raw = has ? (input[f.key] ?? null) : null;
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value === null || value === '') {
      if (f.isRequired) errors[f.key] = 'This field is required';
      delete values[f.key];
    } else if (f.type === 'NUMBER') {
      if (!Number.isFinite(Number(value))) errors[f.key] = 'Enter a number';
      values[f.key] = Number(value);
    } else if (f.type === 'BOOLEAN') values[f.key] = value === true || value === 'true';
    else {
      if (f.type === 'SELECT' && !f.options.includes(String(value))) errors[f.key] = 'Choose one of the options';
      if (f.type === 'URL' && !c.httpUrl.safeParse(value).success) errors[f.key] = 'Enter a web address';
      if (f.type === 'DATE' && !c.day.safeParse(value).success) errors[f.key] = 'Enter a date';
      values[f.key] = String(value);
    }
  }
  if (Object.keys(errors).length > 0) throw invalid('Check the highlighted fields', { customFields: errors });
  row.customFields = values;
}

function tagIds(x: Act, names: string[]) {
  return [...new Set(names.map((n) => n.trim()).filter(Boolean))].map((name) => {
    let tag = x.db.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!tag) x.db.tags.push((tag = { id: newId(), name, color: 'gray' }));
    return tag.id;
  });
}

const activeUser = (x: Act, id: string) => {
  const user = x.db.users.find((u) => u.id === id && u.status === 'ACTIVE');
  if (!user) throw invalid('That person does not have an active account', { fields: { ownerId: 'Choose a person' } });
  return user;
};
const identity = (x: Act, r: { email?: string | null; phone?: string | null }) => ({
  emailNormalized: normalizeEmail(r.email),
  phoneNormalized: normalizePhone(r.phone, x.db.settings.defaultCountry),
});
export const sameLeads = (x: Act, person: { email?: string | null; phone?: string | null }) => {
  const mine = identity(x, person);
  return x.db.leads
    .filter((l) => !l.archivedAt)
    .map((lead) => ({ lead, reasons: duplicateReasons(mine, identity(x, lead)) }))
    .filter((m) => m.reasons.length > 0)
    .slice(0, 10);
};

/** The place in a column between two neighbours, or at its top. */
function rank(rows: (LeadRow | DealRow)[], stageId: string, above?: string | null, below?: string | null) {
  const column = rows.filter((r) => r.stageId === stageId);
  const a = column.find((r) => r.id === above)?.boardRank;
  const b = column.find((r) => r.id === below)?.boardRank;
  if (a !== undefined && b !== undefined) return (a + b) / 2;
  if (a !== undefined) return a + 1024;
  if (b !== undefined) return b - 1024;
  return Math.min(1024, ...column.map((r) => r.boardRank)) - 1024;
}

// ───────────── Leads ─────────────

const touchOf = (a: NonNullable<LeadInput['attribution']>, kind: c.Touch['kind']): c.Touch => ({
  id: newId(),
  kind,
  gclid: a.gclid || null,
  gbraid: a.gbraid || null,
  wbraid: a.wbraid || null,
  utmSource: a.utmSource ?? null,
  utmMedium: a.utmMedium ?? null,
  utmCampaign: a.utmCampaign ?? null,
  utmTerm: a.utmTerm ?? null,
  utmContent: a.utmContent ?? null,
  landingPageUrl: a.landingPageUrl ?? null,
  referrerUrl: a.referrerUrl ?? null,
  occurredAt: time(a.occurredAt) ?? now(),
});

export function createLead(
  x: Act,
  input: LeadInput,
  options: { flagDuplicates?: boolean; activity?: string } = {},
): LeadRow {
  const { db } = x;
  if (input.email && !normalizeEmail(input.email))
    throw invalid('Check the email address', { fields: { email: 'Enter a valid email address' } });
  const same = sameLeads(x, input);
  if (same.length > 0 && !input.allowDuplicate && !options.flagDuplicates)
    throw new DomainError('DUPLICATE', 'A lead with this email or phone already exists', {
      candidates: same.map(({ lead, reasons }) => ({
        id: lead.id,
        fullName: lead.fullName,
        company: lead.company,
        stageName: find(db.leadStages, lead.stageId, 'Stage').name,
        ownerName: db.users.find((u) => u.id === lead.ownerId)?.name ?? null,
        reasons,
        createdAt: lead.createdAt,
      })),
    });
  const owner = input.ownerId ? activeUser(x, input.ownerId) : null;
  const stages = db.leadStages.filter((s) => s.isActive).sort((a, b) => a.position - b.position);
  const initial = stages.find((s) => s.isDefault) ?? stages[0];
  if (!initial) throw conflict('Add a lead stage first');
  const stage = input.stageId ? stages.find((s) => s.id === input.stageId) : initial;
  if (!stage) throw invalid('Choose a stage', { fields: { stageId: 'Choose a stage' } });
  if (stage !== initial) assertStageChange(input, initial, stage, []);
  const hasTouch = input.attribution && Object.values(input.attribution).some(Boolean);
  const lead: LeadRow = {
    ...stamp(),
    archivedAt: null,
    number: Math.max(0, ...db.leads.map((l) => l.number)) + 1,
    fullName: input.fullName,
    email: input.email ?? null,
    phone: input.phone ?? null,
    company: input.company ?? null,
    jobTitle: input.jobTitle ?? null,
    sourceId: input.sourceId ?? null,
    campaignId: input.campaignId ?? null,
    adPlatform: input.adPlatform ?? (input.attribution?.gclid ? 'google_ads' : null),
    adGroup: input.adGroup ?? null,
    enquiredAt: time(input.enquiredAt) ?? now(),
    ownerId: owner?.id ?? null,
    createdById: x.userId,
    stageId: stage.id,
    boardRank: rank(db.leads, stage.id),
    dealValue: input.dealValue ?? null,
    currency: input.currency ?? db.settings.defaultCurrency,
    expectedCloseDate: input.expectedCloseDate ?? null,
    followUpAt: time(input.followUpAt),
    description: input.description ?? null,
    lostReason: input.lostReason ?? null,
    contactedAt: null,
    qualifiedAt: null,
    meetingAt: null,
    wonAt: null,
    lostAt: null,
    contactId: input.contactId ?? null,
    organizationId: input.organizationId ?? null,
    adUserDataConsent: input.adUserDataConsent ?? 'UNSPECIFIED',
    adPersonalizationConsent: input.adPersonalizationConsent ?? 'UNSPECIFIED',
    version: 1,
    tagIds: tagIds(x, input.tags ?? []),
    touches:
      hasTouch && input.attribution ? [touchOf(input.attribution, 'FIRST'), touchOf(input.attribution, 'LAST')] : [],
    customFields: {},
  };
  saveCustom(x, 'LEAD', lead, input.customFields, true);
  db.leads.unshift(lead);
  const milestones = enter(lead, stage);
  log(x, 'lead.created', options.activity ?? 'added this lead', { leadId: lead.id });
  if (owner) assigned(x, lead, owner);
  for (const { lead: existing, reasons } of same)
    db.duplicates.unshift({
      id: newId(),
      leadId: lead.id,
      existingLeadId: existing.id,
      reasons,
      status: input.allowDuplicate ? 'KEPT_SEPARATE' : 'PENDING',
      createdAt: now(),
    });
  audit(x, 'lead.created', lead.id);
  fire(x, 'lead.created', lead.id);
  reached(x, lead, stage, milestones);
  return lead;
}

function enter(lead: LeadRow, stage: Db['leadStages'][number]): Milestone[] {
  const date = (v: string | null) => (v ? new Date(v) : null);
  const { dates, milestones } = enterStage(
    stage,
    {
      contactedAt: date(lead.contactedAt),
      qualifiedAt: date(lead.qualifiedAt),
      meetingAt: date(lead.meetingAt),
      wonAt: date(lead.wonAt),
      lostAt: date(lead.lostAt),
    },
    new Date(),
  );
  for (const [key, at] of Object.entries(dates)) if (at) lead[key as keyof typeof dates] = at.toISOString();
  return milestones;
}
function reached(x: Act, lead: LeadRow, stage: Db['leadStages'][number], milestones: Milestone[]) {
  for (const milestone of milestones) convertAd(x, lead, milestone);
  if (milestones.includes('QUALIFIED')) fire(x, 'lead.qualified', lead.id);
  if (stage.category === 'WON' || stage.category === 'LOST') fire(x, 'lead.closed', lead.id);
}
/** Why a milestone cannot be reported, by the product's rules. Consent is never assumed. */
function uploadProblem(lead: LeadRow | undefined): Pick<ConversionRow, 'status' | 'error'> {
  if (!lead) return { status: 'FAILED', error: 'The lead was deleted' };
  if (lead.adUserDataConsent === 'DENIED')
    return { status: 'FAILED', error: 'Not sent, because this person did not agree to it' };
  if (lead.adUserDataConsent === 'UNSPECIFIED')
    return {
      status: 'REQUIRES_ATTENTION',
      error: 'No consent is recorded for this lead. If you have it, record it on the lead, then send again.',
    };
  if (!lead.email && !lead.phone && !lead.touches.some((t) => t.gclid || t.gbraid || t.wbraid))
    return {
      status: 'REQUIRES_ATTENTION',
      error: 'This lead has no click ID, email address or phone number to match',
    };
  return { status: 'SUCCEEDED', error: null };
}
/** The simulated upload to Google Ads. Nothing leaves the browser. */
export function upload(db: Db, row: ConversionRow) {
  const at = now();
  const { status, error } = uploadProblem(db.leads.find((l) => l.id === row.leadId));
  const isSent = status === 'SUCCEEDED';
  Object.assign(row, {
    status,
    error,
    attemptCount: row.attemptCount + 1,
    lastAttemptAt: at,
    processedAt: isSent ? at : null,
    requestId: isSent ? `demo-${row.id.slice(0, 8)}` : null,
  });
  const outcome = isSent ? 'accepted' : status.toLowerCase();
  row.uploads.unshift({ id: newId(), kind: 'upload', outcome, error, createdAt: at });
}
function convertAd(x: Act, lead: LeadRow, milestone: Milestone): boolean {
  const { db } = x;
  const occurredAt = milestone === 'QUALIFIED' ? lead.qualifiedAt : lead.wonAt;
  if (!occurredAt || !isConnected(db, 'google-ads-data-manager')) return false;
  if (db.conversions.some((v) => v.leadId === lead.id && v.milestone === milestone)) return true;
  const row: ConversionRow = {
    id: newId(),
    leadId: lead.id,
    milestone,
    transactionId: `penta-${lead.id}-${milestone.toLowerCase().replace('_', '-')}`,
    conversionActionId: milestone === 'QUALIFIED' ? '900000001' : '900000002',
    occurredAt,
    value: lead.dealValue,
    currency: lead.dealValue === null ? null : lead.currency,
    status: 'PENDING',
    requestId: null,
    attemptCount: 0,
    lastAttemptAt: null,
    processedAt: null,
    nextAttemptAt: null,
    nextStatusCheckAt: null,
    warnings: [],
    error: null,
    createdAt: now(),
    uploads: [],
  };
  upload(db, row);
  db.conversions.unshift(row);
  return true;
}

function assigned(x: Act, lead: LeadRow, owner: { id: string; name: string } | null) {
  x.db.assignments.push({ id: newId(), leadId: lead.id, userId: owner?.id ?? null, assignedAt: now() });
  log(x, 'lead.assigned', owner ? `assigned this lead to ${owner.name}` : 'removed the assigned person', {
    leadId: lead.id,
  });
  notify(
    x,
    owner?.id ?? null,
    'lead.assigned',
    `${lead.fullName} was assigned to you`,
    `/leads/${lead.id}`,
    lead.company,
  );
  fire(x, 'lead.assigned', lead.id);
}

export function check(row: { version: number }, version: number | undefined, what: string) {
  if (version !== undefined && version !== row.version)
    throw conflict(`Someone else changed this ${what}. Reload it and try again.`);
}
const touchRow = (row: { version: number; updatedAt: string }) => {
  row.version++;
  row.updatedAt = now();
};

export function assignLead(x: Act, id: string, ownerId: string | null) {
  const lead = find(x.db.leads, id, 'Lead');
  if (lead.ownerId === ownerId) return;
  const owner = ownerId ? activeUser(x, ownerId) : null;
  audit(x, 'lead.assigned', id, { from: lead.ownerId, to: ownerId });
  lead.ownerId = ownerId;
  touchRow(lead);
  assigned(x, lead, owner);
}

export function updateLead(x: Act, id: string, input: LeadPatch): LeadRow {
  const { version, ownerId, tags, customFields, followUpAt, enquiredAt, ...fields } = input;
  const lead = find(x.db.leads, id, 'Lead');
  check(lead, version, 'lead');
  const before = JSON.stringify(lead);
  Object.assign(lead, given(fields));
  if (followUpAt !== undefined) lead.followUpAt = time(followUpAt);
  if (enquiredAt) lead.enquiredAt = time(enquiredAt) ?? lead.enquiredAt;
  if (tags) lead.tagIds = tagIds(x, tags);
  saveCustom(x, 'LEAD', lead, customFields, false);
  if (JSON.stringify(lead) !== before) {
    touchRow(lead);
    log(x, 'lead.updated', 'updated the details', { leadId: id });
    audit(x, 'lead.updated', id, { fields: Object.keys(given({ ...fields, followUpAt, tags, customFields })) });
    fire(x, 'lead.updated', id);
  }
  if (ownerId !== undefined) assignLead(x, id, ownerId);
  return lead;
}

export function moveLead(x: Act, id: string, input: Move): LeadRow {
  const { db } = x;
  const lead = find(db.leads, id, 'Lead');
  check(lead, input.version, 'lead');
  if (lead.archivedAt) throw conflict('Restore this lead before moving it');
  const to = find(db.leadStages, input.stageId, 'Stage');
  const boardRank = rank(
    db.leads.filter((l) => l !== lead),
    to.id,
    input.beforeId,
    input.afterId,
  );
  if (lead.stageId === to.id) {
    lead.boardRank = boardRank;
    return lead;
  }
  const from = find(db.leadStages, lead.stageId, 'Stage');
  const lostReason = input.lostReason ?? lead.lostReason;
  assertStageChange({ ...lead, lostReason }, from, to, from.allowedStageIds);
  Object.assign(lead, { stageId: to.id, boardRank });
  if (to.category === 'LOST') lead.lostReason = lostReason;
  touchRow(lead);
  const milestones = enter(lead, to);
  log(
    x,
    'lead.stage_changed',
    `moved this lead from ${from.name} to ${to.name}`,
    { leadId: id },
    { detail: to.category === 'LOST' ? lostReason : null },
  );
  audit(x, 'lead.stage_changed', id, { from: from.name, to: to.name });
  fire(x, 'lead.stage_changed', id);
  reached(x, lead, to, milestones);
  return lead;
}

const KINDS = {
  lead: { table: 'leads', link: 'leadId', label: 'Lead' },
  deal: { table: 'deals', link: 'dealId', label: 'Deal' },
  contact: { table: 'contacts', link: 'contactId', label: 'Contact' },
  organization: { table: 'organizations', link: 'organizationId', label: 'Organization' },
} as const;
export type Kind = keyof typeof KINDS;

export function archive(x: Act, kind: Kind, id: string, archived: boolean) {
  const { table, link, label } = KINDS[kind];
  const row = find<Db[typeof table][number]>(x.db[table], id, label);
  if (!!row.archivedAt === archived) return;
  row.archivedAt = archived ? now() : null;
  if ('version' in row) row.version++;
  row.updatedAt = now();
  const word = archived ? 'archived' : 'restored';
  if (kind === 'lead' || kind === 'deal') log(x, `${kind}.${word}`, `${word} this ${kind}`, { [link]: id });
  audit(x, `${kind}.${word}`, id);
}

/** Deletes a record with everything on it. Other records stay and lose the link, as in the real database. */
export function remove(x: Act, kind: Kind, id: string) {
  const { db } = x;
  const { table, link, label } = KINDS[kind];
  find<Db[typeof table][number]>(db[table], id, label);
  const keep = <T>(rows: T[], drop: (row: T) => boolean) => rows.filter((r) => !drop(r));
  const mine = (row: Partial<Links>) => row[link] === id;
  if (kind === 'lead') db.leads = keep(db.leads, (r) => r.id === id);
  if (kind === 'deal') db.deals = keep(db.deals, (r) => r.id === id);
  if (kind === 'contact') db.contacts = keep(db.contacts, (r) => r.id === id);
  if (kind === 'organization') db.organizations = keep(db.organizations, (r) => r.id === id);
  db.notes = keep(db.notes, mine);
  db.activities = keep(db.activities, mine);
  db.attachments = keep(db.attachments, mine);
  if (kind === 'lead' || kind === 'deal') {
    db.tasks = keep(db.tasks, mine);
    db.comments = keep(db.comments, mine);
    db.calls = keep(db.calls, mine);
  }
  if (kind === 'lead') {
    db.messages = keep(db.messages, mine);
    db.assignments = keep(db.assignments, mine);
    db.duplicates = keep(db.duplicates, (d) => d.leadId === id || d.existingLeadId === id);
  }
  const linked: Partial<Links>[] = [...db.leads, ...db.deals, ...db.contacts, ...db.threads, ...db.calls];
  for (const row of linked) if (row[link] === id) row[link] = null;
  audit(x, `${kind}.deleted`, id);
}

export function resolveDuplicate(x: Act, id: string, action: 'keep_separate' | 'update_existing') {
  const { db } = x;
  const match = find(db.duplicates, id, 'Duplicate');
  if (match.status !== 'PENDING') throw conflict('Someone has already reviewed this');
  if (action === 'update_existing') {
    const newer = find(db.leads, match.leadId, 'Lead');
    const existing = find(db.leads, match.existingLeadId, 'Lead');
    const FILL = [
      'email',
      'phone',
      'company',
      'jobTitle',
      'dealValue',
      'followUpAt',
      'expectedCloseDate',
      'description',
      'organizationId',
      'contactId',
    ] as const;
    Object.assign(existing, Object.fromEntries(FILL.filter((k) => existing[k] === null).map((k) => [k, newer[k]])));
    const last = newer.touches.find((t) => t.kind === 'LAST');
    if (last) {
      for (const t of existing.touches) if (t.kind === 'LAST') t.kind = 'REPEAT';
      existing.touches.push({ ...last, id: newId() });
      if (!existing.touches.some((t) => t.kind === 'FIRST'))
        existing.touches.push({ ...last, id: newId(), kind: 'FIRST' });
    }
    touchRow(existing);
    newer.archivedAt ??= now();
    touchRow(newer);
    const label = (l: LeadRow) => `L-${String(l.number).padStart(4, '0')}`;
    log(
      x,
      'lead.repeat_enquiry',
      `added a repeat enquiry from ${label(newer)}`,
      { leadId: existing.id },
      { detail: newer.description },
    );
    log(x, 'lead.archived', `archived this lead as a repeat of ${label(existing)}`, { leadId: newer.id });
  }
  match.status = action === 'keep_separate' ? 'KEPT_SEPARATE' : 'UPDATED_EXISTING';
  audit(x, 'duplicate.resolved', id, { action });
}

// ───────────── Deals ─────────────

export function createDeal(x: Act, input: z.output<typeof c.createDealInput>, from?: { leadId: string }): DealRow {
  const { db } = x;
  const stages = db.dealStages.filter((s) => s.isActive).sort((a, b) => a.position - b.position);
  const stage = input.stageId
    ? stages.find((s) => s.id === input.stageId)
    : (stages.find((s) => s.isDefault) ?? stages[0]);
  if (!stage) throw invalid('Choose a stage', { fields: { stageId: 'Choose a stage' } });
  if (stage.category === 'LOST' && !input.lostReason)
    throw invalid('Say why the deal was lost', { missingFields: ['lostReason'] });
  if (input.ownerId && !from) activeUser(x, input.ownerId);
  const deal: DealRow = {
    ...stamp(),
    archivedAt: null,
    number: Math.max(0, ...db.deals.map((d) => d.number)) + 1,
    name: input.name,
    organizationId: input.organizationId ?? null,
    contactId: input.contactId ?? null,
    leadId: from?.leadId ?? null,
    ownerId: input.ownerId ?? null,
    convertedById: from ? x.userId : null,
    convertedAt: from ? now() : null,
    value: input.value ?? null,
    currency: input.currency ?? db.settings.defaultCurrency,
    expectedCloseDate: input.expectedCloseDate ?? null,
    stageId: stage.id,
    boardRank: rank(db.deals, stage.id),
    probability: input.probability ?? stage.probability,
    lostReason: input.lostReason ?? null,
    description: input.description ?? null,
    closedAt: stage.category === 'OPEN' ? null : now(),
    version: 1,
    customFields: {},
  };
  saveCustom(x, 'DEAL', deal, input.customFields, !from);
  db.deals.unshift(deal);
  log(x, 'deal.created', 'created this deal', { dealId: deal.id });
  audit(x, 'deal.created', deal.id);
  notify(x, deal.ownerId, 'deal.assigned', `The deal ${deal.name} was assigned to you`, `/deals/${deal.id}`);
  return deal;
}

export function updateDeal(x: Act, id: string, input: z.output<typeof c.updateDealInput>): DealRow {
  const { version, ownerId, customFields, ...fields } = input;
  const deal = find(x.db.deals, id, 'Deal');
  check(deal, version, 'deal');
  const isMoved = ownerId !== undefined && ownerId !== deal.ownerId;
  const owner = isMoved && ownerId ? activeUser(x, ownerId) : null;
  Object.assign(deal, given(fields));
  saveCustom(x, 'DEAL', deal, customFields, false);
  touchRow(deal);
  const changed = Object.keys(given({ ...fields, customFields }));
  if (changed.length > 0) {
    log(x, 'deal.updated', 'updated the details', { dealId: id });
    audit(x, 'deal.updated', id, { fields: changed });
  }
  if (isMoved) {
    deal.ownerId = ownerId;
    log(x, 'deal.assigned', owner ? `assigned this deal to ${owner.name}` : 'removed the owner', { dealId: id });
    audit(x, 'deal.assigned', id, { to: ownerId });
    notify(x, ownerId, 'deal.assigned', `The deal ${deal.name} was assigned to you`, `/deals/${id}`);
  }
  return deal;
}

export function moveDeal(x: Act, id: string, input: Move): DealRow {
  const { db } = x;
  const deal = find(db.deals, id, 'Deal');
  check(deal, input.version, 'deal');
  if (deal.archivedAt) throw conflict('Restore this deal before moving it');
  const to = find(db.dealStages, input.stageId, 'Stage');
  const boardRank = rank(
    db.deals.filter((d) => d !== deal),
    to.id,
    input.beforeId,
    input.afterId,
  );
  if (deal.stageId === to.id) {
    deal.boardRank = boardRank;
    return deal;
  }
  if (!to.isActive) throw conflict(`"${to.name}" is disabled`);
  const lostReason = input.lostReason ?? deal.lostReason;
  if (to.category === 'LOST' && !lostReason)
    throw invalid('Say why the deal was lost', { missingFields: ['lostReason'] });
  const from = find(db.dealStages, deal.stageId, 'Stage');
  Object.assign(deal, {
    stageId: to.id,
    boardRank,
    probability: to.probability,
    lostReason: to.category === 'LOST' ? lostReason : deal.lostReason,
    closedAt: to.category === 'OPEN' ? null : (deal.closedAt ?? now()),
  });
  touchRow(deal);
  log(
    x,
    'deal.stage_changed',
    `moved this deal from ${from.name} to ${to.name}`,
    { dealId: id },
    { detail: to.category === 'LOST' ? lostReason : null },
  );
  audit(x, 'deal.stage_changed', id, { from: from.name, to: to.name });
  return deal;
}

export const newContact = (input: Partial<ContactRow> & { fullName: string }): ContactRow => ({
  ...stamp(),
  archivedAt: null,
  email: null,
  phone: null,
  jobTitle: null,
  organizationId: null,
  customFields: {},
  ...input,
});
export const newOrganization = (input: { name: string }): Db['organizations'][number] => ({
  ...stamp(),
  archivedAt: null,
  website: null,
  industry: null,
  address: null,
  location: null,
  companySize: null,
  description: null,
  customFields: {},
  ...input,
});

export function convertLead(x: Act, leadId: string, input: z.output<typeof c.convertLeadInput>): DealRow {
  const { db } = x;
  const lead = find(db.leads, leadId, 'Lead');
  if (lead.archivedAt) throw conflict('Restore this lead before creating a deal');
  if (db.deals.some((d) => d.leadId === leadId && d.name === input.dealName))
    throw conflict('This lead already has a deal with this name', { fields: { dealName: 'Already used' } });
  let organizationId = input.organizationId ?? lead.organizationId;
  if (!organizationId && lead.company) {
    const name = lead.company;
    let same = db.organizations.find((o) => !o.archivedAt && o.name.toLowerCase() === name.toLowerCase());
    if (!same) db.organizations.unshift((same = newOrganization({ name })));
    organizationId = same.id;
  }
  let contactId = input.contactId ?? lead.contactId;
  if (!contactId) {
    const mine = identity(x, lead);
    const same = db.contacts.find((p) => {
      if (p.archivedAt) return false;
      const reasons = duplicateReasons(mine, identity(x, p));
      return (
        reasons.includes('email') ||
        (reasons.includes('phone') && p.fullName.toLowerCase() === lead.fullName.toLowerCase())
      );
    });
    const { fullName, email, phone, jobTitle } = lead;
    const contact = same ?? newContact({ fullName, email, phone, jobTitle, organizationId });
    if (!same) db.contacts.unshift(contact);
    contactId = contact.id;
  }
  Object.assign(lead, { contactId, organizationId });
  touchRow(lead);
  const deal = createDeal(
    x,
    {
      name: input.dealName,
      value: input.value === undefined ? lead.dealValue : input.value,
      currency: input.currency ?? lead.currency,
      expectedCloseDate: input.expectedCloseDate === undefined ? lead.expectedCloseDate : input.expectedCloseDate,
      stageId: input.stageId,
      contactId,
      organizationId,
      ownerId: lead.ownerId ?? x.userId,
      description: lead.description,
      lostReason: null,
    },
    { leadId },
  );
  log(x, 'lead.converted', `created the deal ${input.dealName}`, { leadId });
  audit(x, 'lead.converted', leadId, { dealId: deal.id });
  return deal;
}

// ───────────── Tasks ─────────────

export function createTask(x: Act, input: z.output<typeof c.createTaskInput>): TaskRow {
  const { db } = x;
  if (input.leadId) find(db.leads, input.leadId, 'Lead');
  if (input.dealId) find(db.deals, input.dealId, 'Deal');
  const task: TaskRow = {
    ...stamp(),
    title: input.title,
    description: input.description ?? null,
    status: input.status ?? 'TODO',
    priority: input.priority ?? 'MEDIUM',
    dueAt: time(input.dueAt),
    completedAt: input.status === 'DONE' ? now() : null,
    remindBeforeMin: input.remindBeforeMin === undefined ? 60 : input.remindBeforeMin,
    assigneeId: input.assigneeId === undefined ? x.userId : input.assigneeId,
    createdById: x.userId,
    leadId: input.leadId ?? null,
    dealId: input.dealId ?? null,
  };
  db.tasks.unshift(task);
  if (task.leadId || task.dealId)
    log(x, 'task.created', 'added a task', { leadId: task.leadId, dealId: task.dealId }, { detail: task.title });
  audit(x, 'task.created', task.id);
  notify(x, task.assigneeId, 'task.assigned', `New task: ${task.title}`, `/tasks?task=${task.id}`);
  if (task.leadId) fire(x, 'task.created', task.leadId);
  return task;
}

export function updateTask(x: Act, id: string, input: z.output<typeof c.updateTaskInput>): TaskRow {
  const task = find(x.db.tasks, id, 'Task');
  const finished = input.status === 'DONE' && task.status !== 'DONE';
  const reassigned = input.assigneeId !== undefined && input.assigneeId !== task.assigneeId;
  Object.assign(task, given(input), { updatedAt: now() });
  if (input.dueAt !== undefined) task.dueAt = time(input.dueAt);
  if (finished) task.completedAt = now();
  else if (input.status && input.status !== 'DONE') task.completedAt = null;
  if (finished && (task.leadId || task.dealId))
    log(x, 'task.completed', 'finished a task', { leadId: task.leadId, dealId: task.dealId }, { detail: task.title });
  audit(x, 'task.updated', id, { fields: Object.keys(given(input)) });
  if (reassigned) notify(x, task.assigneeId, 'task.assigned', `New task: ${task.title}`, `/tasks?task=${id}`);
  return task;
}

// ───────────── Email ─────────────

export function sendEmail(x: Act, input: z.output<typeof c.composeInput>, senderId = x.db.meId): string {
  const { db } = x;
  if (input.send && !isConnected(db, 'gmail'))
    throw invalid('Connect your mailbox in Integrations before sending. You can save this as a draft.');
  const sender = find(db.users, senderId, 'User');
  const draft = input.draftId ? db.emails.find((m) => m.id === input.draftId && m.status === 'DRAFT') : undefined;
  if (input.draftId && !draft) throw notFound('Draft');
  const known = draft?.threadId ?? input.threadId;
  const thread = known ? find(db.threads, known, 'Email') : null;
  let target = thread?.ownerId === senderId ? thread : null;
  if (!target)
    db.threads.unshift(
      (target = {
        id: newId(),
        subject: input.subject,
        snippet: null,
        ownerId: senderId,
        leadId: input.leadId ?? thread?.leadId ?? null,
        dealId: input.dealId ?? thread?.dealId ?? null,
        contactId: input.contactId ?? thread?.contactId ?? null,
        isRead: true,
        lastMessageAt: now(),
      }),
    );
  const message: Db['emails'][number] = {
    id: draft?.id ?? newId(),
    threadId: target.id,
    direction: 'OUTBOUND',
    status: input.send ? 'SENT' : 'DRAFT',
    fromAddress: sender.email,
    fromName: sender.name,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    bodyText: input.body,
    bodyHtml: null,
    sentAt: input.send ? now() : null,
    error: null,
  };
  if (draft) Object.assign(draft, message);
  else db.emails.push(message);
  for (const f of db.attachments) {
    if (input.attachmentIds.includes(f.id)) f.emailId = message.id;
    else if (f.emailId === message.id) f.emailId = null;
  }
  if (input.send) {
    target.subject ||= input.subject;
    target.snippet = input.body.replace(/\s+/g, ' ').slice(0, 160);
    target.lastMessageAt = now();
    const isPrivate = !target.leadId && !target.dealId;
    log(
      { ...x, userId: senderId },
      'email.sent',
      'sent an email',
      { leadId: target.leadId, dealId: target.dealId, contactId: isPrivate ? target.contactId : null },
      { detail: input.subject, isPrivate },
    );
    audit(x, 'email.queued', message.id);
  }
  return target.id;
}

// ───────────── Automations ─────────────

type Step = c.AutomationStep;
/** An automation can set off another, but not without end. */
const MAX_DEPTH = 5;

const fill = (db: Db, text: string, lead: LeadRow) => {
  const names: Record<string, string | null | undefined> = {
    'lead.fullName': lead.fullName,
    'lead.company': lead.company,
    'lead.email': lead.email,
    'lead.phone': lead.phone,
    'owner.name': db.users.find((u) => u.id === lead.ownerId)?.name,
  };
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => names[key] ?? '').trim();
};

/** Does one step. A text says why it was left out; a refusal is an error. */
function act(x: Act, step: Exclude<Step, { type: 'if' | 'delay' }>, lead: LeadRow): { skip?: string; detail?: string } {
  const { db } = x;
  switch (step.type) {
    case 'assign_lead': {
      const last = (id: string) =>
        Math.max(0, ...db.assignments.filter((a) => a.userId === id).map((a) => Date.parse(a.assignedAt)));
      const active = step.userIds.filter((id) => db.users.some((u) => u.id === id && u.status === 'ACTIVE'));
      const next = step.mode === 'user' ? step.userIds[0] : active.sort((a, b) => last(a) - last(b))[0];
      if (!next) throw invalid('None of the chosen people is active');
      assignLead(x, lead.id, next);
      return { detail: db.users.find((u) => u.id === next)?.name };
    }
    case 'update_field': {
      const { field, value } = step;
      const isNumber = field === 'dealValue' || field === 'followUpAt';
      const raw = value === '' || value === null ? null : isNumber ? Number(value) : fill(db, String(value), lead);
      const changed = c.updateLeadInput.safeParse({
        [field]:
          field === 'followUpAt' && raw !== null ? new Date(Date.now() + Number(raw) * 86_400_000).toISOString() : raw,
      });
      if (!changed.success) throw invalid('Check the new value of the field');
      updateLead(x, lead.id, changed.data);
      return {};
    }
    case 'change_stage':
      if (lead.stageId === step.stageId) return { skip: 'It is already in this stage' };
      moveLead(x, lead.id, { stageId: step.stageId });
      return { detail: db.leadStages.find((s) => s.id === step.stageId)?.name };
    case 'create_task': {
      const title = fill(db, step.title, lead).slice(0, 200) || 'Follow up';
      const owner = db.users.find((u) => u.id === lead.ownerId && u.status === 'ACTIVE');
      createTask(x, {
        title,
        description: step.description ? fill(db, step.description, lead) : null,
        priority: step.priority,
        dueAt: new Date(Date.now() + step.dueInHours * 3_600_000).toISOString(),
        assigneeId: owner?.id ?? null,
        leadId: lead.id,
      });
      return { detail: title };
    }
    case 'send_email': {
      if (!lead.email) return { skip: 'The lead has no email address' };
      const owner = db.users.find((u) => u.id === lead.ownerId && u.status === 'ACTIVE');
      if (!owner) throw invalid('Nobody is assigned whose mailbox could send this');
      if (!owner.automatedEmail) throw invalid(`${owner.name} has not allowed automations to send from their mailbox`);
      const input = { leadId: lead.id, to: [lead.email], subject: fill(db, step.subject, lead), send: true };
      sendEmail(x, c.composeInput.parse({ ...input, body: fill(db, step.body, lead) }), owner.id);
      return {};
    }
    case 'send_notification': {
      const managers = db.roles.find((r) => r.key === 'manager')?.id;
      const to =
        step.to === 'owner'
          ? [lead.ownerId]
          : db.users.filter((u) => u.roleId === managers && u.status === 'ACTIVE').map((u) => u.id);
      if (!to.some(Boolean)) return { skip: step.to === 'owner' ? 'Nobody is assigned' : 'There are no managers' };
      for (const id of to) notify(x, id, 'automation', fill(db, step.title, lead), `/leads/${lead.id}`);
      return {};
    }
    case 'create_activity':
      log(x, 'automation.note', fill(db, step.summary, lead), { leadId: lead.id });
      return {};
    case 'start_conversion':
      return convertAd(x, lead, step.milestone) ? {} : { skip: 'There is nothing to report for this lead' };
    case 'call_webhook':
      return { skip: 'The showcase does not call other services' };
  }
}

/** Runs what an event sets off. In the product a background program does this a moment later. */
function fire(x: Act, trigger: c.Trigger, leadId: string) {
  const { db } = x;
  for (const automation of db.automations.filter((a) => a.isEnabled && a.trigger === trigger)) {
    const lead = db.leads.find((l) => l.id === leadId && !l.archivedAt);
    if (!lead || !matches(c.LEAD_FIELDS, automation.conditions, lead)) continue;
    const run: Db['executions'][number] = {
      id: newId(),
      automationId: automation.id,
      recordId: leadId,
      status: 'SUCCEEDED',
      log: [],
      error: null,
      startedAt: now(),
      finishedAt: now(),
    };
    db.executions.unshift(run);
    automation.lastRunAt = now();
    if (x.depth >= MAX_DEPTH) {
      Object.assign(run, { status: 'SKIPPED', error: 'Stopped, because automations kept setting off each other' });
      continue;
    }
    const as: Act = { db, userId: null, via: automation.name, depth: x.depth + 1 };
    const steps: Step[] = [...automation.steps];
    for (let step = steps.shift(); step; step = steps.shift()) {
      const entry = (outcome: string, detail?: string) =>
        run.log.push({ step: step?.type ?? '', outcome, ...(detail ? { detail } : {}), at: now() });
      if (step.type === 'delay') {
        // ponytail: no clock runs while the page is closed, so what comes after a wait never happens here.
        entry('done', 'The showcase stops here. The product goes on after the wait.');
        Object.assign(run, { status: 'WAITING', finishedAt: null });
        break;
      }
      if (step.type === 'if') {
        const isMatch = matches(c.LEAD_FIELDS, step.conditions, lead);
        entry('done', isMatch ? 'It matched' : 'It did not match');
        steps.unshift(...(isMatch ? step.then : step.else));
        continue;
      }
      try {
        const { skip, detail } = act(as, step, lead);
        entry(skip ? 'skipped' : 'done', skip ?? detail);
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        entry('failed', error.message);
        Object.assign(run, { status: 'FAILED', error: error.message });
        break;
      }
    }
  }
}
