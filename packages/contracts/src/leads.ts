import { z } from 'zod';
import {
  color,
  currency,
  customValues,
  day,
  flag,
  id,
  isoDate,
  money,
  optionalEmail,
  optionalUrl,
  pageQuery,
  ref,
  text,
} from './common';
import { filterGroup, filterParam, tag } from './filters';

export const stageCategory = z.enum(['OPEN', 'QUALIFIED', 'NOT_QUALIFIED', 'WON', 'LOST']);
export type StageCategory = z.infer<typeof stageCategory>;

export const stageSummary = z.object({ id, name: z.string(), color, category: stageCategory, position: z.number() });
export type StageSummary = z.infer<typeof stageSummary>;
export const leadStage = stageSummary.extend({
  isActive: z.boolean(),
  isDefault: z.boolean(),
  metricKey: z.string().nullable(),
  requiredFields: z.array(z.string()),
  /** Empty means any stage. */
  allowedStageIds: z.array(id),
  leadCount: z.number(),
});
export type LeadStage = z.infer<typeof leadStage>;
export const leadStageInput = z.object({
  name: z.string().trim().min(1).max(60),
  color,
  category: stageCategory,
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  metricKey: z.enum(['contacted', 'meeting']).nullable().default(null),
  requiredFields: z.array(z.string().max(60)).max(20).default([]),
  allowedStageIds: z.array(id).max(50).default([]),
});
export const reorderInput = z.object({ ids: z.array(id).min(1).max(100) });

/** What the AI makes of an enquiry. Only a label: nothing is hidden or deleted because of it. */
export const aiLabel = z.enum(['HOT', 'NORMAL', 'LOW', 'SPAM']);
export type AiLabel = z.infer<typeof aiLabel>;

const clickId = z.string().trim().max(500).nullable().optional();
export const attributionInput = z.object({
  gclid: clickId,
  gbraid: clickId,
  wbraid: clickId,
  utmSource: text(),
  utmMedium: text(),
  utmCampaign: text(),
  utmTerm: text(),
  utmContent: text(),
  landingPageUrl: optionalUrl,
  referrerUrl: optionalUrl,
  occurredAt: isoDate.nullable().optional(),
});
export const touch = z.object({
  id,
  kind: z.enum(['FIRST', 'LAST', 'REPEAT']),
  gclid: z.string().nullable(),
  gbraid: z.string().nullable(),
  wbraid: z.string().nullable(),
  utmSource: z.string().nullable(),
  utmMedium: z.string().nullable(),
  utmCampaign: z.string().nullable(),
  utmTerm: z.string().nullable(),
  utmContent: z.string().nullable(),
  landingPageUrl: z.string().nullable(),
  referrerUrl: z.string().nullable(),
  occurredAt: isoDate,
});
export type Touch = z.infer<typeof touch>;

export const consent = z.enum(['UNSPECIFIED', 'GRANTED', 'DENIED']);
const leadFields = z.object({
  fullName: z.string().trim().min(1, 'Enter a name').max(160),
  email: optionalEmail,
  phone: text(40),
  company: text(160),
  jobTitle: text(120),
  sourceId: id.nullable().optional(),
  campaignId: id.nullable().optional(),
  adPlatform: text(60),
  adGroup: text(160),
  enquiredAt: isoDate.optional(),
  ownerId: id.nullable().optional(),
  stageId: id.optional(),
  dealValue: money.nullable().optional(),
  currency: currency.optional(),
  expectedCloseDate: day.nullable().optional(),
  followUpAt: isoDate.nullable().optional(),
  description: text(5000),
  lostReason: text(300),
  organizationId: id.nullable().optional(),
  contactId: id.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  adUserDataConsent: consent.optional(),
  adPersonalizationConsent: consent.optional(),
  customFields: customValues.optional(),
});
export const createLeadInput = leadFields.extend({
  attribution: attributionInput.optional(),
  /** Set after the user has seen the possible duplicates and chosen to continue. */
  allowDuplicate: z.boolean().default(false),
});
export type CreateLeadInput = z.input<typeof createLeadInput>;
/** Stage changes go through /leads/:id/stage so the rules always run. */
export const updateLeadInput = leadFields
  .omit({ stageId: true })
  .partial()
  .extend({ version: z.number().int().optional() });
export type UpdateLeadInput = z.input<typeof updateLeadInput>;

export const moveInput = z.object({
  stageId: id,
  /** Neighbours in the destination column, for ordering. */
  beforeId: id.nullable().optional(),
  afterId: id.nullable().optional(),
  lostReason: text(300),
  version: z.number().int().optional(),
});
export type MoveInput = z.input<typeof moveInput>;

export const leadListItem = z.object({
  id,
  number: z.number(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  source: ref.nullable(),
  campaign: ref.nullable(),
  adPlatform: z.string().nullable(),
  owner: ref.nullable(),
  stage: stageSummary,
  dealValue: z.number().nullable(),
  currency: z.string(),
  expectedCloseDate: day.nullable(),
  followUpAt: isoDate.nullable(),
  enquiredAt: isoDate,
  tags: z.array(tag),
  aiLabel: aiLabel.nullable(),
  aiReason: z.string().nullable(),
  openTasks: z.number(),
  notesCount: z.number(),
  version: z.number(),
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
  customFields: customValues,
});
export type LeadListItem = z.infer<typeof leadListItem>;

export const lead = leadListItem.extend({
  jobTitle: z.string().nullable(),
  adGroup: z.string().nullable(),
  description: z.string().nullable(),
  lostReason: z.string().nullable(),
  contact: ref.nullable(),
  organization: ref.nullable(),
  createdBy: ref.nullable(),
  /** The last thing a person did here. `via` names the automation or assistant that did it for them. */
  lastChange: z.object({ by: ref, at: isoDate, via: z.string().nullable() }).nullable(),
  touches: z.array(touch),
  deals: z.array(ref),
  contactedAt: isoDate.nullable(),
  qualifiedAt: isoDate.nullable(),
  meetingAt: isoDate.nullable(),
  wonAt: isoDate.nullable(),
  lostAt: isoDate.nullable(),
  adUserDataConsent: consent,
  adPersonalizationConsent: consent,
  pendingDuplicates: z.number(),
});
export type Lead = z.infer<typeof lead>;

export const LEAD_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'enquiredAt',
  'fullName',
  'company',
  'dealValue',
  'followUpAt',
  'expectedCloseDate',
] as const;
const sortParam = (fields: readonly string[]) =>
  z.string().refine((v) => fields.includes(v.replace(/^-/, '')), 'Unknown sort field');

export const leadListQuery = pageQuery.extend({
  search: z.string().trim().max(200).optional(),
  /** Prefix with "-" for descending. */
  sort: sortParam(LEAD_SORT_FIELDS).default('-createdAt'),
  filter: filterParam.optional(),
  archived: flag.optional(),
});
export type LeadListQuery = z.input<typeof leadListQuery>;

export const boardQuery = z.object({
  search: z.string().trim().max(200).optional(),
  filter: filterParam.optional(),
  perStage: z.coerce.number().int().min(1).max(100).default(50),
});
export const leadBoard = z.object({
  columns: z.array(
    z.object({ stage: stageSummary, total: z.number(), totalValue: z.number(), items: z.array(leadListItem) }),
  ),
});
export type LeadBoard = z.infer<typeof leadBoard>;

const selection = z.object({ ids: z.array(id).min(1).max(500) });
export const bulkLeadInput = z.discriminatedUnion('action', [
  selection.extend({ action: z.literal('assign'), ownerId: id.nullable() }),
  selection.extend({
    action: z.literal('update'),
    changes: leadFields
      .pick({ sourceId: true, campaignId: true, followUpAt: true, expectedCloseDate: true })
      .extend({ addTags: z.array(z.string().trim().min(1).max(40)).max(20) })
      .partial(),
  }),
  selection.extend({ action: z.literal('move'), stageId: id }),
  selection.extend({ action: z.literal('archive') }),
  selection.extend({ action: z.literal('restore') }),
]);
export type BulkLeadInput = z.input<typeof bulkLeadInput>;
export const bulkResult = z.object({
  updated: z.number(),
  failed: z.array(z.object({ id, message: z.string() })),
});

export const duplicateCheckInput = z.object({ email: optionalEmail, phone: text(40), excludeId: id.optional() });
export const duplicateCandidate = z.object({
  /** Null when the record belongs to someone else and the user may not open it. */
  id: id.nullable(),
  fullName: z.string(),
  company: z.string().nullable(),
  stageName: z.string().nullable(),
  ownerName: z.string().nullable(),
  reasons: z.array(z.enum(['email', 'phone'])),
  createdAt: isoDate,
});
export type DuplicateCandidate = z.infer<typeof duplicateCandidate>;
export const duplicateMatch = z.object({
  id,
  lead: leadListItem,
  existing: leadListItem,
  reasons: z.array(z.enum(['email', 'phone'])),
  status: z.enum(['PENDING', 'KEPT_SEPARATE', 'UPDATED_EXISTING']),
  createdAt: isoDate,
});
export type DuplicateMatch = z.infer<typeof duplicateMatch>;
/** "update_existing" fills blanks on the older lead, moves attribution over and archives the newer one. */
export const resolveDuplicateInput = z.object({ action: z.enum(['keep_separate', 'update_existing']) });

export const convertLeadInput = z.object({
  dealName: z.string().trim().min(1).max(160),
  value: money.nullable().optional(),
  currency: currency.optional(),
  expectedCloseDate: day.nullable().optional(),
  stageId: id.optional(),
  /** Use an existing record, or leave empty to match or create one from the lead. */
  contactId: id.nullable().optional(),
  organizationId: id.nullable().optional(),
});
export type ConvertLeadInput = z.input<typeof convertLeadInput>;
export const exportQuery = z.object({
  format: z.enum(['csv', 'xlsx']).default('csv'),
  search: z.string().max(200).optional(),
  filter: filterParam.optional(),
  archived: flag.optional(),
});
export const source = z.object({ id, key: z.string(), name: z.string(), isActive: z.boolean() });
export type Source = z.infer<typeof source>;
export const sourceInput = z.object({ name: z.string().trim().min(1).max(60), isActive: z.boolean().default(true) });
export const campaign = z.object({
  id,
  name: z.string(),
  platform: z.string(),
  externalId: z.string().nullable(),
  budget: z.number().nullable(),
  leadCount: z.number(),
});
export type Campaign = z.infer<typeof campaign>;
export const campaignInput = z.object({
  name: z.string().trim().min(1).max(160),
  platform: z.string().trim().min(1).max(60).default('other'),
  externalId: text(100),
  budget: money.nullable().optional(),
});
export { filterGroup, sortParam };
