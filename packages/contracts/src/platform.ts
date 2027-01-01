import { z } from 'zod';
import { currency, day, httpUrl, id, isoDate, pageQuery, recordType, ref, text } from './common';
import { filterGroup, tag } from './filters';
import { stageSummary } from './leads';

// Settings and custom fields
export const workspaceSettings = z.object({
  name: z.string().trim().min(1).max(120),
  defaultCurrency: currency,
  defaultCountry: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code'),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown time zone'),
  createLeadFromEmail: z.boolean(),
});
export type WorkspaceSettings = z.infer<typeof workspaceSettings>;
export const customFieldType = z.enum(['TEXT', 'TEXTAREA', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT', 'URL']);
export type CustomFieldType = z.infer<typeof customFieldType>;
export const customFieldInput = z
  .object({
    recordType: recordType.exclude(['TASK']),
    label: z.string().trim().min(1).max(80),
    type: customFieldType,
    options: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
    isRequired: z.boolean().default(false),
    isActive: z.boolean().default(true),
  })
  .refine((v) => v.type !== 'SELECT' || v.options.length > 0, {
    path: ['options'],
    message: 'Add at least one option',
  });
/** The type and record cannot change once values may exist. */
export const customFieldPatch = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  isRequired: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
export const customField = z.object({
  id,
  recordType,
  key: z.string(),
  label: z.string(),
  type: customFieldType,
  options: z.array(z.string()),
  isRequired: z.boolean(),
  isActive: z.boolean(),
  position: z.number(),
});
export type CustomField = z.infer<typeof customField>;

// Lead forms
export const formField = z.object({
  /** A lead field name, or cf_<key> for a custom field. */
  key: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .max(80),
  label: z.string().trim().min(1).max(160),
  type: z.enum(['text', 'email', 'tel', 'textarea', 'number', 'select', 'checkbox', 'hidden']),
  required: z.boolean().default(false),
  placeholder: z.string().max(160).optional(),
  options: z.array(z.string().max(120)).max(100).optional(),
  /** Fixed value, for hidden fields. */
  value: z.string().max(500).optional(),
  maxLength: z.number().int().min(1).max(5000).optional(),
});
export type FormField = z.infer<typeof formField>;
export const formStatus = z.enum(['DRAFT', 'PUBLISHED', 'DISABLED']);
export const leadFormInput = z.object({
  name: z.string().trim().min(1).max(120),
  fields: z.array(formField).min(1).max(40),
  submitLabel: z.string().trim().min(1).max(60).default('Send'),
  successMessage: z.string().trim().min(1).max(500).default('Thanks. We will be in touch soon.'),
  redirectUrl: httpUrl.nullable().optional(),
  allowedOrigins: z.array(z.url()).max(20).default([]),
  defaultOwnerId: id.nullable().optional(),
});
export const leadForm = z.object({
  id,
  publicKey: z.string(),
  name: z.string(),
  status: formStatus,
  fields: z.array(formField),
  submitLabel: z.string(),
  successMessage: z.string(),
  redirectUrl: z.string().nullable(),
  allowedOrigins: z.array(z.string()),
  defaultOwnerId: id.nullable(),
  submissionCount: z.number(),
  updatedAt: isoDate,
});
export type LeadForm = z.infer<typeof leadForm>;
const touchPayload = z.record(z.string(), z.string().max(2000).nullable());
export const formSubmission = z.object({
  submissionKey: z.string().min(8).max(100),
  values: z.record(z.string(), z.union([z.string().max(5000), z.boolean(), z.number()])),
  firstTouch: touchPayload.optional(),
  lastTouch: touchPayload.optional(),
  /** Passed through from the site's own consent tool. Absent means not specified. */
  consent: z.object({ adUserData: z.boolean().optional(), adPersonalization: z.boolean().optional() }).optional(),
  /** Hidden trap field. People leave it empty. */
  website_url: z.string().max(500).optional(),
});
export type FormSubmission = z.infer<typeof formSubmission>;
export const publicForm = z.object({ fields: z.array(formField), submitLabel: z.string() });
export type PublicForm = z.infer<typeof publicForm>;
export const formResult = z.object({ message: z.string(), redirectUrl: z.string().nullable() });
export type FormResult = z.infer<typeof formResult>;

// Connectors
export const connectionStatus = z.enum(['NOT_CONFIGURED', 'DEMO', 'CONNECTED', 'SYNCING', 'ERROR', 'DISCONNECTED']);
export type ConnectionStatus = z.infer<typeof connectionStatus>;
export const configField = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(['text', 'secret', 'select', 'boolean', 'number']),
  required: z.boolean(),
  help: z.string().optional(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** The page offers to make up this secret. */
  canCreate: z.boolean().optional(),
});
export type ConfigField = z.infer<typeof configField>;
export const connector = z.object({
  key: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  category: z.enum(['email', 'advertising', 'messaging', 'telephony', 'website']),
  capabilities: z.array(z.string()),
  auth: z.enum(['oauth2', 'secret']),
  /** Whether people can sign in now, or what is missing first. Null for services without a sign-in. */
  signIn: z.enum(['ready', 'needs_app', 'needs_settings']).nullable(),
  scope: z.enum(['workspace', 'user']),
  configFields: z.array(configField),
  webhookUrl: z.string().nullable(),
  /** Address of the mailbox a colleague shares with the team, if there is one. */
  teamMailbox: z.string().nullable(),
  connection: z
    .object({
      id,
      status: connectionStatus,
      isShared: z.boolean(),
      accountLabel: z.string().nullable(),
      config: z.record(z.string(), z.unknown()),
      /** Which secrets are stored. Their values are never returned. */
      secretsSet: z.array(z.string()),
      authExpiresAt: isoDate.nullable(),
      lastSyncAt: isoDate.nullable(),
      lastHealthCheckAt: isoDate.nullable(),
      lastError: z.string().nullable(),
      /** Emails in the CRM that came through this mailbox. Disconnecting removes them. */
      storedEmails: z.number().int(),
    })
    .nullable(),
});
export type Connector = z.infer<typeof connector>;
export const shareMailboxInput = z.object({ isShared: z.boolean() });
export const connectorConfigInput = z.object({
  config: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])),
  /** Omitted secrets keep their stored value. */
  secrets: z.record(z.string(), z.string().max(5000)).default({}),
});
export const outsideForms = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      isActive: z.boolean(),
      questions: z.array(z.object({ key: z.string(), label: z.string(), isKnown: z.boolean() })),
    }),
  ),
  /** Question to lead field. A question that is not here goes into the description. */
  mapping: z.record(z.string(), z.string()),
});
export type OutsideForms = z.infer<typeof outsideForms>;
export const fieldMappingInput = z.object({ mapping: z.record(z.string().max(500), z.string().max(100)) });
export const webhookEvent = z.object({
  id,
  connectorKey: z.string(),
  externalId: z.string(),
  isTest: z.boolean(),
  status: z.enum(['RECEIVED', 'PROCESSING', 'PROCESSED', 'DUPLICATE', 'FAILED']),
  attempts: z.number(),
  error: z.string().nullable(),
  resultLeadId: id.nullable(),
  receivedAt: isoDate,
  processedAt: isoDate.nullable(),
});
export type WebhookEvent = z.infer<typeof webhookEvent>;

// Website forms API
/** What became of one submission. It names the fields that were filled, never what people wrote in them. */
export const submission = z.object({
  id,
  /** The sender's own ID, if it sent one. */
  submissionId: z.string().nullable(),
  formType: z.string().nullable(),
  source: z.string().nullable(),
  fields: z.array(z.string()),
  /** `waiting`: stored, and the lead follows. `failed`: stored, and an admin can process it again. */
  status: z.enum(['created', 'waiting', 'failed']),
  leadId: id.nullable(),
  error: z.string().nullable(),
  receivedAt: isoDate,
});
export type Submission = z.infer<typeof submission>;
export const submissionResult = submission.extend({ message: z.string(), isRepeat: z.boolean() });
export type SubmissionResult = z.infer<typeof submissionResult>;
const filterText = z.string().trim().max(300).optional().catch(undefined);
/** A blank or unusable value counts as left out. */
export const submissionQuery = z.object({
  formType: filterText,
  source: filterText,
  submissionId: filterText,
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  pageSize: z.coerce.number().int().min(1).max(100).catch(25),
});
export type SubmissionQuery = z.infer<typeof submissionQuery>;

// Conversions
export const conversionMilestone = z.enum(['QUALIFIED', 'NOT_QUALIFIED', 'CLOSED_WON']);
export const conversionStatus = z.enum([
  'PENDING',
  'PROCESSING',
  'SUBMITTED',
  'SUCCEEDED',
  'FAILED',
  'REQUIRES_ATTENTION',
]);
export type ConversionStatus = z.infer<typeof conversionStatus>;
export const conversion = z.object({
  id,
  lead: ref.nullable(),
  milestone: conversionMilestone,
  transactionId: z.string(),
  conversionActionId: z.string().nullable(),
  occurredAt: isoDate,
  value: z.number().nullable(),
  currency: z.string().nullable(),
  status: conversionStatus,
  requestId: z.string().nullable(),
  attemptCount: z.number(),
  lastAttemptAt: isoDate.nullable(),
  processedAt: isoDate.nullable(),
  nextAttemptAt: isoDate.nullable(),
  nextStatusCheckAt: isoDate.nullable(),
  warnings: z.array(z.string()),
  error: z.string().nullable(),
  isDemo: z.boolean(),
  logs: z
    .array(z.object({ id, kind: z.string(), outcome: z.string(), error: z.string().nullable(), createdAt: isoDate }))
    .optional(),
});
export type Conversion = z.infer<typeof conversion>;
export const conversionListQuery = pageQuery.extend({ status: conversionStatus.optional(), leadId: id.optional() });

// Automations
export const TRIGGERS = {
  'lead.created': 'Lead created',
  'lead.updated': 'Lead updated',
  'lead.stage_changed': 'Lead stage changed',
  'lead.assigned': 'Lead assigned',
  'lead.qualified': 'Lead qualified',
  'lead.closed': 'Lead won or lost',
  'task.created': 'Task created',
  'task.overdue': 'Task overdue',
  'email.received': 'Email received',
  'message.received': 'Message received',
  schedule: 'On a schedule',
} as const;
export type Trigger = keyof typeof TRIGGERS;
export const trigger = z.enum(Object.keys(TRIGGERS) as [Trigger, ...Trigger[]]);

const body = z.string().trim().min(1).max(5000);
export const automationAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('assign_lead'),
    mode: z.enum(['user', 'round_robin']),
    userIds: z.array(id).min(1).max(100),
  }),
  z.object({
    type: z.literal('update_field'),
    field: z.enum(['company', 'jobTitle', 'adPlatform', 'dealValue', 'followUpAt', 'description']),
    value: z.union([z.string().max(2000), z.number(), z.null()]),
  }),
  z.object({ type: z.literal('change_stage'), stageId: id }),
  z.object({
    type: z.literal('create_task'),
    title: z.string().trim().min(1).max(200),
    description: text(2000),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
    dueInHours: z.number().min(0).max(8760).default(24),
  }),
  z.object({ type: z.literal('send_email'), subject: z.string().trim().min(1).max(300), body }),
  z.object({
    type: z.literal('send_notification'),
    to: z.enum(['owner', 'managers']),
    title: z.string().trim().min(1).max(200),
  }),
  z.object({ type: z.literal('call_webhook'), url: httpUrl }),
  z.object({ type: z.literal('create_activity'), summary: z.string().trim().min(1).max(500) }),
  z.object({ type: z.literal('start_conversion'), milestone: conversionMilestone }),
]);
export type AutomationAction = z.infer<typeof automationAction>;
const simpleStep = z.union([
  automationAction,
  z.object({ type: z.literal('delay'), minutes: z.number().int().min(1).max(129_600) }),
]);
/** "if" steps hold one level of branches, which keeps the editor and the run log readable. */
export const automationStep = z.union([
  simpleStep,
  z.object({
    type: z.literal('if'),
    conditions: filterGroup,
    then: z.array(simpleStep).max(20),
    else: z.array(simpleStep).max(20).default([]),
  }),
]);
export type AutomationStep = z.infer<typeof automationStep>;
export const automationInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: text(500),
    trigger,
    schedule: z.string().trim().max(100).nullable().optional(),
    conditions: filterGroup.default({ match: 'all', conditions: [] }),
    steps: z.array(automationStep).min(1, 'Add at least one step').max(30),
    isEnabled: z.boolean().default(false),
  })
  .refine((v) => v.trigger !== 'schedule' || !!v.schedule, { path: ['schedule'], message: 'Choose when it runs' });
export type AutomationInput = z.input<typeof automationInput>;
export const automation = z.object({
  id,
  name: z.string(),
  description: z.string().nullable(),
  trigger,
  schedule: z.string().nullable(),
  conditions: filterGroup,
  steps: z.array(automationStep),
  isEnabled: z.boolean(),
  lastRunAt: isoDate.nullable(),
  runCount: z.number(),
  failureCount: z.number(),
});
export type Automation = z.infer<typeof automation>;
export const execution = z.object({
  id,
  status: z.enum(['RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'FAILED']),
  record: ref.nullable(),
  log: z.array(z.object({ step: z.string(), outcome: z.string(), detail: z.string().optional(), at: isoDate })),
  error: z.string().nullable(),
  startedAt: isoDate,
  finishedAt: isoDate.nullable(),
});
export type Execution = z.infer<typeof execution>;

// Imports
export const importInput = z.object({
  attachmentKey: z.string().max(200),
  fileName: z.string().max(255),
  /** File column → lead field. */
  mapping: z.record(z.string(), z.string().max(80)),
  duplicateMode: z.enum(['skip', 'update', 'create']).default('skip'),
});
export const importPreview = z.object({
  attachmentKey: z.string(),
  fileName: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.string())),
  totalRows: z.number(),
  suggestedMapping: z.record(z.string(), z.string()),
});
export type ImportPreview = z.infer<typeof importPreview>;
export const importJob = z.object({
  id,
  fileName: z.string(),
  status: z.enum(['PENDING', 'RUNNING', 'COMPLETED', 'FAILED']),
  totalRows: z.number(),
  createdRows: z.number(),
  updatedRows: z.number(),
  skippedRows: z.number(),
  failedRows: z.number(),
  errors: z.array(z.object({ row: z.number(), message: z.string() })),
  createdAt: isoDate,
  finishedAt: isoDate.nullable(),
});
export type ImportJob = z.infer<typeof importJob>;

// Dashboard and reports
export const rangePreset = z.enum([
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'previous_month',
  'this_quarter',
  'custom',
]);
export type RangePreset = z.infer<typeof rangePreset>;
export const rangeQuery = z
  .object({
    range: rangePreset.default('this_month'),
    from: day.optional(),
    to: day.optional(),
    ownerId: id.optional(),
  })
  .refine((v) => v.range !== 'custom' || (v.from && v.to && v.from <= v.to), 'Choose a start and end date');
export type RangeQuery = z.input<typeof rangeQuery>;
const bucket = z.object({
  key: z.string(),
  label: z.string(),
  leads: z.number(),
  qualified: z.number(),
  won: z.number(),
  revenue: z.number(),
});
export type ReportBucket = z.infer<typeof bucket>;
export const dashboard = z.object({
  range: z.object({ from: isoDate, to: isoDate }),
  currency: z.string(),
  totals: z.object({
    totalLeads: z.number(),
    newLeads: z.number(),
    contacted: z.number(),
    qualified: z.number(),
    meetings: z.number(),
    won: z.number(),
    lost: z.number(),
    openDeals: z.number(),
    pipelineValue: z.number(),
    wonRevenue: z.number(),
    qualifiedRate: z.number(),
    wonRate: z.number(),
    needFollowUp: z.number(),
    overdueFollowUps: z.number(),
  }),
  /** The same length of time immediately before. */
  previous: z.object({ newLeads: z.number(), qualified: z.number(), won: z.number(), wonRevenue: z.number() }),
  /** Amounts in currencies other than the workspace default, which are left out of the totals. */
  otherCurrencies: z.array(z.string()),
  trend: z.array(z.object({ date: day, leads: z.number(), qualified: z.number(), won: z.number() })),
  stages: z.array(z.object({ id, name: z.string(), color: z.string(), count: z.number() })),
  sources: z.array(bucket),
  campaigns: z.array(bucket),
  team: z.array(bucket),
  followUps: z.array(
    z.object({ id, name: z.string(), owner: z.string().nullable(), followUpAt: isoDate, isOverdue: z.boolean() }),
  ),
});
export type Dashboard = z.infer<typeof dashboard>;
export const REPORTS = {
  sources: 'Leads by source',
  campaigns: 'Campaign quality',
  stages: 'Leads by stage',
  team: 'Salesperson performance',
  assignments: 'Lead assignment',
  lost: 'Closed lost reasons',
  conversions: 'Google Ads conversions',
} as const;
export type ReportKey = keyof typeof REPORTS;
export const reportKey = z.enum(Object.keys(REPORTS) as [ReportKey, ...ReportKey[]]);
export const report = z.object({
  key: reportKey,
  title: z.string(),
  currency: z.string(),
  columns: z.array(
    z.object({ key: z.string(), label: z.string(), type: z.enum(['text', 'number', 'percent', 'money']) }),
  ),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
});
export type Report = z.infer<typeof report>;
export const reportExportQuery = rangeQuery.safeExtend({ format: z.enum(['csv', 'xlsx']).default('csv') });
export const reportFrequency = z.enum(['DAILY', 'WEEKLY', 'MONTHLY']);
export type ReportFrequency = z.infer<typeof reportFrequency>;
export const reportSchedule = z.object({ report: reportKey, frequency: reportFrequency });
export type ReportSchedule = z.infer<typeof reportSchedule>;

export const auditEntry = z.object({
  id,
  actor: ref.nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  changes: z.record(z.string(), z.unknown()),
  createdAt: isoDate,
});
export type AuditEntry = z.infer<typeof auditEntry>;
export const auditQuery = pageQuery.extend({ entityType: z.string().max(60).optional(), actorId: id.optional() });

/** Choices for menus, loaded once. Users are limited to active accounts. */
export const lookups = z.object({
  users: z.array(ref),
  leadStages: z.array(stageSummary),
  dealStages: z.array(stageSummary),
  sources: z.array(ref),
  campaigns: z.array(ref),
  tags: z.array(tag),
  organizations: z.array(ref),
  customFields: z.array(customField),
});
export type Lookups = z.infer<typeof lookups>;
