/** The showcase's records: sample data from data.json, changed by the visitor and kept in their browser. */
import type * as c from '@pentacrm/contracts';
import { invalid } from '@pentacrm/domain/errors';
import sample from './data.json';

export interface Links {
  leadId: string | null;
  dealId: string | null;
  contactId: string | null;
  organizationId: string | null;
}
type Custom = Record<string, string | number | boolean | null>;
interface Timed {
  id: string;
  createdAt: string;
  updatedAt: string;
}
interface Filed extends Timed {
  archivedAt: string | null;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  automatedEmail: boolean;
  status: c.User['status'];
  roleId: string;
  lastLoginAt: string | null;
  createdAt: string;
}
export interface OrganizationRow extends Filed {
  name: string;
  website: string | null;
  industry: string | null;
  address: string | null;
  location: string | null;
  companySize: string | null;
  description: string | null;
  customFields?: Custom;
}
export interface ContactRow extends Filed {
  fullName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  organizationId: string | null;
  customFields?: Custom;
}
export interface LeadRow extends Filed {
  number: number;
  fullName: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  sourceId: string | null;
  campaignId: string | null;
  adPlatform: string | null;
  adGroup: string | null;
  enquiredAt: string;
  ownerId: string | null;
  createdById: string | null;
  stageId: string;
  boardRank: number;
  dealValue: number | null;
  currency: string;
  expectedCloseDate: string | null;
  followUpAt: string | null;
  description: string | null;
  lostReason: string | null;
  contactedAt: string | null;
  qualifiedAt: string | null;
  meetingAt: string | null;
  wonAt: string | null;
  lostAt: string | null;
  contactId: string | null;
  organizationId: string | null;
  adUserDataConsent: c.Lead['adUserDataConsent'];
  adPersonalizationConsent: c.Lead['adPersonalizationConsent'];
  version: number;
  tagIds: string[];
  touches: c.Touch[];
  customFields: Custom;
}
export interface DealRow extends Filed {
  number: number;
  name: string;
  organizationId: string | null;
  contactId: string | null;
  leadId: string | null;
  ownerId: string | null;
  convertedById: string | null;
  convertedAt: string | null;
  value: number | null;
  currency: string;
  expectedCloseDate: string | null;
  stageId: string;
  boardRank: number;
  probability: number;
  lostReason: string | null;
  description: string | null;
  closedAt: string | null;
  version: number;
  customFields: Custom;
}
export interface TaskRow extends Timed {
  title: string;
  description: string | null;
  status: c.TaskStatus;
  priority: c.Priority;
  dueAt: string | null;
  completedAt: string | null;
  remindBeforeMin: number | null;
  assigneeId: string | null;
  createdById: string | null;
  leadId: string | null;
  dealId: string | null;
}
export interface NoteRow extends Timed, Links {
  title: string | null;
  body: string;
  isPrivate: boolean;
  authorId: string | null;
}
export interface CommentRow {
  id: string;
  body: string;
  authorId: string | null;
  mentionIds: string[];
  leadId: string | null;
  dealId: string | null;
  createdAt: string;
}
export interface CallRow {
  id: string;
  direction: c.Call['direction'];
  status: c.Call['status'];
  fromNumber: string | null;
  toNumber: string | null;
  durationSec: number;
  startedAt: string;
  summary: string | null;
  provider: string;
  userId: string | null;
  leadId: string | null;
  dealId: string | null;
  contactId: string | null;
}
export interface FileRow extends Links {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedById: string;
  createdAt: string;
  emailId: string | null;
  /** The file itself, in base64. */
  content: string;
}
export interface ActivityRow extends Links {
  id: string;
  type: string;
  summary: string;
  data: Record<string, unknown>;
  actorId: string | null;
  isPrivate: boolean;
  occurredAt: string;
}
export interface ThreadRow {
  id: string;
  subject: string;
  snippet: string | null;
  ownerId: string | null;
  leadId: string | null;
  dealId: string | null;
  contactId: string | null;
  isRead: boolean;
  lastMessageAt: string;
}
export type EmailRow = Omit<c.EmailMessage, 'attachments'> & { threadId: string };
export type MessageRow = c.Message & { leadId: string };
export type ConversionRow = Omit<c.Conversion, 'lead' | 'logs' | 'isDemo'> & {
  leadId: string;
  createdAt: string;
  uploads: NonNullable<c.Conversion['logs']>;
};
export type ExecutionRow = Omit<c.Execution, 'record'> & { automationId: string; recordId: string };

export interface Db {
  capturedAt: string;
  /** When this visitor's copy was made. */
  startedAt: string;
  meId: string;
  appearance: c.Appearance;
  settings: c.WorkspaceSettings;
  users: UserRow[];
  roles: Omit<c.Role, 'userCount'>[];
  teams: { id: string; name: string; members: { id: string; isLead: boolean }[] }[];
  leadStages: Omit<c.LeadStage, 'leadCount'>[];
  dealStages: Omit<c.DealStage, 'dealCount'>[];
  sources: c.Source[];
  campaigns: Omit<c.Campaign, 'leadCount'>[];
  tags: c.Tag[];
  customFields: c.CustomField[];
  organizations: OrganizationRow[];
  contacts: ContactRow[];
  leads: LeadRow[];
  deals: DealRow[];
  tasks: TaskRow[];
  notes: NoteRow[];
  comments: CommentRow[];
  calls: CallRow[];
  attachments: FileRow[];
  activities: ActivityRow[];
  assignments: { id: string; leadId: string; userId: string | null; assignedAt: string }[];
  duplicates: {
    id: string;
    leadId: string;
    existingLeadId: string;
    reasons: ('email' | 'phone')[];
    status: c.DuplicateMatch['status'];
    createdAt: string;
  }[];
  views: Omit<c.SavedView, 'ownerName' | 'canEdit'>[];
  notifications: (c.Notification & { userId: string })[];
  audit: (Omit<c.AuditEntry, 'actor'> & { actorId: string | null })[];
  threads: ThreadRow[];
  emails: EmailRow[];
  messages: MessageRow[];
  templates: c.MessageTemplate[];
  conversions: ConversionRow[];
  forms: c.LeadForm[];
  automations: Omit<c.Automation, 'runCount' | 'failureCount'>[];
  executions: ExecutionRow[];
  connectors: c.Connector[];
  outsideForms: Record<string, c.OutsideForms>;
  webhookEvents: c.WebhookEvent[];
  schedules: c.ReportSchedule[];
  imports: c.ImportJob[];
}

const KEY = 'pentacrm-showcase';
const DAY = 86_400_000;
/** After this long the sample dates would look old, so the visitor gets a new copy. */
const KEEP = 7 * DAY;

/** A copy of the sample data as if it had been made now: every date moves by the same amount. */
function fresh(now = Date.now()): Db {
  const shift = now - Date.parse(sample.capturedAt);
  const db = JSON.parse(JSON.stringify(sample), (_, value: unknown) => {
    if (typeof value !== 'string') return value;
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value)) return new Date(Date.parse(value) + shift).toISOString();
    if (/^\d{4}-\d\d-\d\d$/.test(value))
      return new Date(Date.parse(value) + Math.round(shift / DAY) * DAY).toISOString().slice(0, 10);
    return value;
  }) as Db;
  return { ...db, capturedAt: sample.capturedAt, startedAt: new Date(now).toISOString() };
}

/** The browser's storage. A browser that blocks it still works, until the page is loaded again. */
const storage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

let db: Db | null = null;
let saved: string | null = null;

/** The current records. Another tab may have changed them, so the saved copy is compared each time. */
export function open(): Db {
  const raw = storage()?.getItem(KEY) ?? null;
  if (db && raw === saved) return db;
  saved = raw;
  db = null;
  try {
    const kept = raw ? (JSON.parse(raw) as Db) : null;
    if (kept?.capturedAt === sample.capturedAt && Date.now() - Date.parse(kept.startedAt) < KEEP) db = kept;
  } catch {
    // Not readable: start again from the sample data.
  }
  db ??= fresh();
  return db;
}

/** Makes a change and saves it. If anything fails, nothing has changed. */
export function change<T>(run: (db: Db) => T): T {
  const now = open();
  const before = JSON.stringify(now);
  try {
    const result = run(now);
    const text = JSON.stringify(now);
    const store = storage();
    if (store) {
      try {
        store.setItem(KEY, text);
      } catch {
        throw invalid('This browser has no room left for the showcase. Remove a file, or start over.');
      }
      saved = text;
    }
    return result;
  } catch (error) {
    db = JSON.parse(before) as Db;
    throw error;
  }
}

/** Back to the sample data. */
export function startOver(): void {
  storage()?.removeItem(KEY);
  db = null;
  saved = null;
}
