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
import { filterParam } from './filters';
import { leadListItem, sortParam, stageSummary } from './leads';

const listQuery = (sorts: readonly string[], fallback: string) =>
  pageQuery.extend({
    search: z.string().trim().max(200).optional(),
    sort: sortParam(sorts).default(fallback),
    filter: filterParam.optional(),
    archived: flag.optional(),
  });

// Organizations
const organizationFields = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(160),
  website: optionalUrl,
  industry: text(120),
  address: text(500),
  location: text(160),
  companySize: text(40),
  description: text(5000),
  customFields: customValues.optional(),
});
export const organizationInput = organizationFields;
export const organizationPatch = organizationFields.partial();
export const organizationListQuery = listQuery(['name', 'createdAt', 'updatedAt'], 'name');
export const organizationListItem = z.object({
  id,
  name: z.string(),
  website: z.string().nullable(),
  industry: z.string().nullable(),
  location: z.string().nullable(),
  companySize: z.string().nullable(),
  contactCount: z.number(),
  leadCount: z.number(),
  dealCount: z.number(),
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type OrganizationListItem = z.infer<typeof organizationListItem>;

// Contacts
const contactFields = z.object({
  fullName: z.string().trim().min(1, 'Enter a name').max(160),
  email: optionalEmail,
  phone: text(40),
  jobTitle: text(120),
  organizationId: id.nullable().optional(),
  customFields: customValues.optional(),
});
export const contactInput = contactFields;
export const contactPatch = contactFields.partial();
export const contactListQuery = listQuery(['fullName', 'createdAt', 'updatedAt'], 'fullName').extend({
  organizationId: id.optional(),
});
export const contactListItem = z.object({
  id,
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
  organization: ref.nullable(),
  leadCount: z.number(),
  dealCount: z.number(),
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type ContactListItem = z.infer<typeof contactListItem>;

// Deals
export const dealStage = stageSummary.extend({
  probability: z.number(),
  isActive: z.boolean(),
  isDefault: z.boolean(),
  dealCount: z.number(),
});
export type DealStage = z.infer<typeof dealStage>;
export const dealStageInput = z.object({
  name: z.string().trim().min(1).max(60),
  color,
  category: z.enum(['OPEN', 'WON', 'LOST']),
  probability: z.number().int().min(0).max(100),
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});
const dealFields = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(160),
  organizationId: id.nullable().optional(),
  contactId: id.nullable().optional(),
  ownerId: id.nullable().optional(),
  value: money.nullable().optional(),
  currency: currency.optional(),
  expectedCloseDate: day.nullable().optional(),
  probability: z.number().int().min(0).max(100).optional(),
  description: text(5000),
  lostReason: text(300),
  customFields: customValues.optional(),
});
export const createDealInput = dealFields.extend({ stageId: id.optional() });
export const updateDealInput = dealFields.partial().extend({ version: z.number().int().optional() });
export const dealListQuery = listQuery(
  ['createdAt', 'updatedAt', 'name', 'value', 'expectedCloseDate', 'probability'],
  '-createdAt',
);
export const dealListItem = z.object({
  id,
  number: z.number(),
  name: z.string(),
  organization: ref.nullable(),
  contact: ref.nullable(),
  owner: ref.nullable(),
  leadId: id.nullable(),
  value: z.number().nullable(),
  currency: z.string(),
  expectedCloseDate: day.nullable(),
  stage: stageSummary,
  probability: z.number(),
  openTasks: z.number(),
  notesCount: z.number(),
  version: z.number(),
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type DealListItem = z.infer<typeof dealListItem>;
export const deal = dealListItem.extend({
  lead: ref.nullable(),
  convertedBy: ref.nullable(),
  convertedAt: isoDate.nullable(),
  description: z.string().nullable(),
  lostReason: z.string().nullable(),
  closedAt: isoDate.nullable(),
  customFields: customValues,
});
export type Deal = z.infer<typeof deal>;
export const dealBoard = z.object({
  columns: z.array(
    z.object({ stage: stageSummary, total: z.number(), totalValue: z.number(), items: z.array(dealListItem) }),
  ),
});
export type DealBoard = z.infer<typeof dealBoard>;

/** Linked records are limited to those the user may see. */
export const contact = contactListItem.extend({
  leads: z.array(leadListItem),
  deals: z.array(dealListItem),
  customFields: customValues,
});
export type Contact = z.infer<typeof contact>;
export const organization = organizationListItem.extend({
  address: z.string().nullable(),
  description: z.string().nullable(),
  contacts: z.array(contactListItem),
  leads: z.array(leadListItem),
  deals: z.array(dealListItem),
  customFields: customValues,
});
export type Organization = z.infer<typeof organization>;

// Tasks
export const taskStatus = z.enum(['BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']);
export type TaskStatus = z.infer<typeof taskStatus>;
export const priority = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export type Priority = z.infer<typeof priority>;
const taskFields = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200),
  description: text(5000),
  status: taskStatus.optional(),
  priority: priority.optional(),
  dueAt: isoDate.nullable().optional(),
  remindBeforeMin: z.number().int().min(0).max(43_200).nullable().optional(),
  assigneeId: id.nullable().optional(),
  leadId: id.nullable().optional(),
  dealId: id.nullable().optional(),
});
export const createTaskInput = taskFields;
export type CreateTaskInput = z.input<typeof createTaskInput>;
export const updateTaskInput = taskFields.partial();
export const taskListQuery = pageQuery.extend({
  search: z.string().trim().max(200).optional(),
  scope: z.enum(['mine', 'team', 'overdue']).default('mine'),
  status: taskStatus.optional(),
  priority: priority.optional(),
  assigneeId: id.optional(),
  leadId: id.optional(),
  dealId: id.optional(),
});
export const task = z.object({
  id,
  title: z.string(),
  description: z.string().nullable(),
  status: taskStatus,
  priority,
  dueAt: isoDate.nullable(),
  completedAt: isoDate.nullable(),
  remindBeforeMin: z.number().nullable(),
  assignee: ref.nullable(),
  createdBy: ref.nullable(),
  lead: ref.nullable(),
  deal: ref.nullable(),
  isOverdue: z.boolean(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Task = z.infer<typeof task>;

// Notes, comments, calls, attachments, timeline
export const parentQuery = z
  .object({ leadId: id.optional(), dealId: id.optional(), contactId: id.optional(), organizationId: id.optional() })
  .refine((v) => Object.values(v).filter(Boolean).length === 1, 'Name exactly one parent record');
export type ParentRef = { leadId?: string; dealId?: string; contactId?: string; organizationId?: string };
const parent = {
  leadId: id.optional(),
  dealId: id.optional(),
  contactId: id.optional(),
  organizationId: id.optional(),
};
// Patches come from fields without defaults: a default survives .partial() and would overwrite stored values.
const noteFields = z.object({
  title: text(160),
  body: z.string().trim().min(1, 'Write something first').max(20_000),
  isPrivate: z.boolean(),
});
export const noteInput = noteFields.extend({ ...parent, isPrivate: z.boolean().default(false) });
export const notePatch = noteFields.partial();
export const note = z.object({
  id,
  title: z.string().nullable(),
  body: z.string(),
  isPrivate: z.boolean(),
  author: ref.nullable(),
  canEdit: z.boolean(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Note = z.infer<typeof note>;
export const commentInput = z.object({
  leadId: id.optional(),
  dealId: id.optional(),
  body: z.string().trim().min(1, 'Write something first').max(5000),
  mentionIds: z.array(id).max(20).default([]),
});
export const comment = z.object({
  id,
  body: z.string(),
  author: ref.nullable(),
  mentions: z.array(ref),
  canEdit: z.boolean(),
  createdAt: isoDate,
});
export type Comment = z.infer<typeof comment>;
export const direction = z.enum(['INBOUND', 'OUTBOUND']);
export const callStatus = z.enum(['RINGING', 'IN_PROGRESS', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED']);
export const callInput = z.object({
  leadId: id.optional(),
  dealId: id.optional(),
  direction,
  status: callStatus.default('COMPLETED'),
  phoneNumber: text(40),
  durationSec: z.number().int().min(0).max(86_400).default(0),
  startedAt: isoDate.optional(),
  summary: text(5000),
});
export const call = z.object({
  id,
  direction,
  status: callStatus,
  fromNumber: z.string().nullable(),
  toNumber: z.string().nullable(),
  durationSec: z.number(),
  startedAt: isoDate,
  summary: z.string().nullable(),
  /** On this API, which checks access and fetches it from the provider. */
  recordingUrl: z.string().nullable(),
  provider: z.string(),
  user: ref.nullable(),
});
export type Call = z.infer<typeof call>;
export const startCallInput = z.object({ leadId: id.optional(), dealId: id.optional(), contactId: id.optional() });
export const attachment = z.object({
  id,
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  uploadedBy: ref.nullable(),
  createdAt: isoDate,
});
export type Attachment = z.infer<typeof attachment>;
export const activity = z.object({
  id,
  type: z.string(),
  summary: z.string(),
  data: z.record(z.string(), z.unknown()),
  actor: ref.nullable(),
  /** The record it happened on, for feeds that span records. */
  record: z.object({ type: z.enum(['lead', 'deal', 'contact', 'organization']), id, name: z.string() }).nullable(),
  occurredAt: isoDate,
});
export type Activity = z.infer<typeof activity>;
export const activityQuery = pageQuery.extend({ type: z.string().max(60).optional() });

export const searchQuery = z.object({ q: z.string().trim().min(2).max(100) });
export const searchResult = z.object({
  type: z.enum(['lead', 'deal', 'contact', 'organization', 'task']),
  id,
  title: z.string(),
  subtitle: z.string().nullable(),
});
export type SearchResult = z.infer<typeof searchResult>;
