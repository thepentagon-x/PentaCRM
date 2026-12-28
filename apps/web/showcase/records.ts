/** Turns stored rows into the answers of the API. Counts and names are worked out each time, so they follow changes. */
import type * as c from '@pentacrm/contracts';
import { notFound } from '@pentacrm/domain/errors';
import type {
  CallRow,
  CommentRow,
  ContactRow,
  ConversionRow,
  DealRow,
  Db,
  FileRow,
  LeadRow,
  Links,
  NoteRow,
  OrganizationRow,
  TaskRow,
  ThreadRow,
  UserRow,
} from './store';

export const find = <T extends { id: string }>(rows: T[], id: string | null | undefined, what: string): T => {
  const row = rows.find((r) => r.id === id);
  if (!row) throw notFound(what);
  return row;
};
export const ref = (rows: { id: string; name: string }[], id: string | null | undefined): c.Ref | null => {
  const row = rows.find((r) => r.id === id);
  return row ? { id: row.id, name: row.name } : null;
};
export const personRef = (rows: { id: string; fullName: string }[], id: string | null | undefined): c.Ref | null => {
  const row = rows.find((r) => r.id === id);
  return row ? { id: row.id, name: row.fullName } : null;
};
const isOpen = (t: TaskRow) => t.status !== 'DONE' && t.status !== 'CANCELLED';
const live = <T extends { archivedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.archivedAt);
const stageOut = ({ id, name, color, category, position }: c.StageSummary): c.StageSummary => ({
  id,
  name,
  color,
  category,
  position,
});
export const activeStages = (stages: (c.StageSummary & { isActive: boolean })[]) =>
  stages
    .filter((s) => s.isActive)
    .sort((a, b) => a.position - b.position)
    .map(stageOut);

const work = (db: Db, key: 'leadId' | 'dealId', id: string) => ({
  openTasks: db.tasks.filter((t) => t[key] === id && isOpen(t)).length,
  notesCount: db.notes.filter((n) => n[key] === id && (!n.isPrivate || n.authorId === db.meId)).length,
});

export const leadItem = (db: Db, l: LeadRow): c.LeadListItem => ({
  id: l.id,
  number: l.number,
  fullName: l.fullName,
  email: l.email,
  phone: l.phone,
  company: l.company,
  source: ref(db.sources, l.sourceId),
  campaign: ref(db.campaigns, l.campaignId),
  adPlatform: l.adPlatform,
  owner: ref(db.users, l.ownerId),
  stage: stageOut(find(db.leadStages, l.stageId, 'Stage')),
  dealValue: l.dealValue,
  currency: l.currency,
  expectedCloseDate: l.expectedCloseDate,
  followUpAt: l.followUpAt,
  enquiredAt: l.enquiredAt,
  tags: db.tags.filter((t) => l.tagIds.includes(t.id)),
  ...work(db, 'leadId', l.id),
  version: l.version,
  archivedAt: l.archivedAt,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
  customFields: l.customFields,
});

export const leadFull = (db: Db, l: LeadRow): c.Lead => ({
  ...leadItem(db, l),
  jobTitle: l.jobTitle,
  adGroup: l.adGroup,
  description: l.description,
  lostReason: l.lostReason,
  contact: personRef(db.contacts, l.contactId),
  organization: ref(db.organizations, l.organizationId),
  createdBy: ref(db.users, l.createdById),
  touches: [...l.touches].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
  deals: db.deals.filter((d) => d.leadId === l.id).map(({ id, name }) => ({ id, name })),
  contactedAt: l.contactedAt,
  qualifiedAt: l.qualifiedAt,
  meetingAt: l.meetingAt,
  wonAt: l.wonAt,
  lostAt: l.lostAt,
  adUserDataConsent: l.adUserDataConsent,
  adPersonalizationConsent: l.adPersonalizationConsent,
  pendingDuplicates: db.duplicates.filter(
    (d) => d.status === 'PENDING' && (d.leadId === l.id || d.existingLeadId === l.id),
  ).length,
});

export const dealItem = (db: Db, d: DealRow): c.DealListItem => ({
  id: d.id,
  number: d.number,
  name: d.name,
  organization: ref(db.organizations, d.organizationId),
  contact: personRef(db.contacts, d.contactId),
  owner: ref(db.users, d.ownerId),
  leadId: d.leadId,
  value: d.value,
  currency: d.currency,
  expectedCloseDate: d.expectedCloseDate,
  stage: stageOut(find(db.dealStages, d.stageId, 'Stage')),
  probability: d.probability,
  ...work(db, 'dealId', d.id),
  version: d.version,
  archivedAt: d.archivedAt,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});
export const dealFull = (db: Db, d: DealRow): c.Deal => ({
  ...dealItem(db, d),
  lead: personRef(db.leads, d.leadId),
  convertedBy: ref(db.users, d.convertedById),
  convertedAt: d.convertedAt,
  description: d.description,
  lostReason: d.lostReason,
  closedAt: d.closedAt,
  customFields: d.customFields,
});

export const contactItem = (db: Db, x: ContactRow): c.ContactListItem => ({
  id: x.id,
  fullName: x.fullName,
  email: x.email,
  phone: x.phone,
  jobTitle: x.jobTitle,
  organization: ref(db.organizations, x.organizationId),
  leadCount: live(db.leads).filter((l) => l.contactId === x.id).length,
  dealCount: live(db.deals).filter((d) => d.contactId === x.id).length,
  archivedAt: x.archivedAt,
  createdAt: x.createdAt,
  updatedAt: x.updatedAt,
});
export const contactFull = (db: Db, x: ContactRow): c.Contact => ({
  ...contactItem(db, x),
  leads: live(db.leads)
    .filter((l) => l.contactId === x.id)
    .map((l) => leadItem(db, l)),
  deals: live(db.deals)
    .filter((d) => d.contactId === x.id)
    .map((d) => dealItem(db, d)),
  customFields: x.customFields ?? {},
});

export const organizationItem = (db: Db, o: OrganizationRow): c.OrganizationListItem => ({
  id: o.id,
  name: o.name,
  website: o.website,
  industry: o.industry,
  location: o.location,
  companySize: o.companySize,
  contactCount: live(db.contacts).filter((x) => x.organizationId === o.id).length,
  leadCount: live(db.leads).filter((l) => l.organizationId === o.id).length,
  dealCount: live(db.deals).filter((d) => d.organizationId === o.id).length,
  archivedAt: o.archivedAt,
  createdAt: o.createdAt,
  updatedAt: o.updatedAt,
});
export const organizationFull = (db: Db, o: OrganizationRow): c.Organization => ({
  ...organizationItem(db, o),
  address: o.address,
  description: o.description,
  contacts: live(db.contacts)
    .filter((x) => x.organizationId === o.id)
    .map((x) => contactItem(db, x)),
  leads: live(db.leads)
    .filter((l) => l.organizationId === o.id)
    .map((l) => leadItem(db, l)),
  deals: live(db.deals)
    .filter((d) => d.organizationId === o.id)
    .map((d) => dealItem(db, d)),
  customFields: o.customFields ?? {},
});

export const taskOut = (db: Db, t: TaskRow): c.Task => ({
  id: t.id,
  title: t.title,
  description: t.description,
  status: t.status,
  priority: t.priority,
  dueAt: t.dueAt,
  completedAt: t.completedAt,
  remindBeforeMin: t.remindBeforeMin,
  assignee: ref(db.users, t.assigneeId),
  createdBy: ref(db.users, t.createdById),
  lead: personRef(db.leads, t.leadId),
  deal: ref(db.deals, t.dealId),
  isOverdue: isOpen(t) && !!t.dueAt && Date.parse(t.dueAt) < Date.now(),
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

/** What belongs to a record. A deal also shows what happened on the lead it came from. */
export function on(db: Db, parent: Partial<Links>) {
  const dealLead = parent.dealId ? db.deals.find((d) => d.id === parent.dealId)?.leadId : null;
  const given = Object.entries(parent).filter(([, id]) => id) as [keyof Links, string][];
  return (row: Partial<Links>) =>
    given.every(([key, id]) => row[key] === id) || (!!dealLead && row.leadId === dealLead);
}

export const noteOut = (db: Db, n: NoteRow): c.Note => ({
  id: n.id,
  title: n.title,
  body: n.body,
  isPrivate: n.isPrivate,
  author: ref(db.users, n.authorId),
  canEdit: n.authorId === db.meId,
  createdAt: n.createdAt,
  updatedAt: n.updatedAt,
});
export const commentOut = (db: Db, x: CommentRow): c.Comment => ({
  id: x.id,
  body: x.body,
  author: ref(db.users, x.authorId),
  mentions: x.mentionIds.flatMap((id) => ref(db.users, id) ?? []),
  canEdit: x.authorId === db.meId,
  createdAt: x.createdAt,
});
export const callOut = (db: Db, x: CallRow): c.Call => ({
  id: x.id,
  direction: x.direction,
  status: x.status,
  fromNumber: x.fromNumber,
  toNumber: x.toNumber,
  durationSec: x.durationSec,
  startedAt: x.startedAt,
  summary: x.summary,
  recordingUrl: null,
  provider: x.provider,
  user: ref(db.users, x.userId),
});
export const fileOut = (db: Db, f: FileRow): c.Attachment => ({
  id: f.id,
  fileName: f.fileName,
  contentType: f.contentType,
  sizeBytes: f.sizeBytes,
  uploadedBy: ref(db.users, f.uploadedById),
  createdAt: f.createdAt,
});

/** A draft is seen only by the person who writes it. */
export const emailsOf = (db: Db, thread: ThreadRow) =>
  db.emails.filter((m) => m.threadId === thread.id && (m.status !== 'DRAFT' || thread.ownerId === db.meId));
export function threadItem(db: Db, t: ThreadRow): c.ThreadListItem {
  const messages = emailsOf(db, t);
  return {
    id: t.id,
    subject: t.subject,
    snippet: t.snippet,
    participants: [
      ...new Set(messages.flatMap((m) => (m.direction === 'INBOUND' ? [m.fromName ?? m.fromAddress] : m.to))),
    ].slice(0, 5),
    isRead: t.isRead,
    messageCount: messages.length,
    hasAttachments: messages.some((m) => db.attachments.some((f) => f.emailId === m.id)),
    hasDraft: messages.some((m) => m.status === 'DRAFT'),
    lead: personRef(db.leads, t.leadId),
    deal: ref(db.deals, t.dealId),
    contact: personRef(db.contacts, t.contactId),
    lastMessageAt: t.lastMessageAt,
  };
}
export const threadFull = (db: Db, t: ThreadRow): c.Thread => ({
  ...threadItem(db, t),
  messages: emailsOf(db, t).map((m) => ({
    id: m.id,
    direction: m.direction,
    status: m.status,
    fromAddress: m.fromAddress,
    fromName: m.fromName,
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    subject: m.subject,
    bodyText: m.bodyText,
    bodyHtml: m.bodyHtml,
    sentAt: m.sentAt,
    error: m.error,
    attachments: db.attachments.filter((f) => f.emailId === m.id).map((f) => fileOut(db, f)),
  })),
});

export const conversionOut = (db: Db, x: ConversionRow): c.Conversion => ({
  id: x.id,
  lead: personRef(db.leads, x.leadId),
  milestone: x.milestone,
  transactionId: x.transactionId,
  conversionActionId: x.conversionActionId,
  occurredAt: x.occurredAt,
  value: x.value,
  currency: x.currency,
  status: x.status,
  requestId: x.requestId,
  attemptCount: x.attemptCount,
  lastAttemptAt: x.lastAttemptAt,
  processedAt: x.processedAt,
  nextAttemptAt: x.nextAttemptAt,
  nextStatusCheckAt: x.nextStatusCheckAt,
  warnings: x.warnings,
  error: x.error,
  isDemo: true,
});

export const userOut = (db: Db, u: UserRow): c.User => {
  const role = find(db.roles, u.roleId, 'Role');
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    status: u.status,
    role: { id: role.id, key: role.key, name: role.name },
    teams: db.teams.filter((t) => t.members.some((m) => m.id === u.id)).map(({ id, name }) => ({ id, name })),
    lastLoginAt: u.id === db.meId ? db.startedAt : u.lastLoginAt,
    createdAt: u.createdAt,
  };
};
