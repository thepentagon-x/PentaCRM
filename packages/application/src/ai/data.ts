/** What Claude gets to read: records as short facts, read by the same services as the pages, as the same person. */
import type * as c from '@pentacrm/contracts';
import { DomainError, localTime } from '@pentacrm/domain';
import { getDeal } from '../deals';
import { getContact, getOrganization } from '../directory';
import { getThread, listThreads } from '../emails';
import { getLead } from '../leads';
import { listMessages } from '../messages';
import { listActivities, listNotes } from '../records';
import { getTask, listTasks } from '../tasks';
import { settingsOf, type Ctx } from '../context';

const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/**
 * JSON without empty values, with times as the clock of the company shows them. A long result is cut and says so.
 * A closing tag inside a text cannot end the block it is put in.
 */
export function factsText(value: unknown, timezone: string, max = 12_000): string {
  const json = JSON.stringify(value, (_key, v: unknown) =>
    v === null || v === '' || (Array.isArray(v) && v.length === 0)
      ? undefined
      : typeof v === 'string' && INSTANT.test(v)
        ? localTime(new Date(v), timezone).replace('T', ' ')
        : v,
  ).replaceAll('</', '<\\/');
  return json.length <= max
    ? json
    : `${json.slice(0, max)}\n[This result was cut. It shows ${max} of ${json.length} characters.]`;
}
const short = (text: string | null, max: number) => (text && text.length > max ? `${text.slice(0, max)} [cut]` : text);

export const leadRow = (l: c.LeadListItem) => ({
  id: l.id,
  name: l.fullName,
  company: l.company,
  stage: l.stage.name,
  assignedTo: l.owner?.name,
  source: l.source?.name,
  campaign: l.campaign?.name,
  aiLabel: l.aiLabel,
  dealValue: l.dealValue,
  currency: l.dealValue === null ? null : l.currency,
  enquiredAt: l.enquiredAt,
  followUpAt: l.followUpAt,
  expectedClose: l.expectedCloseDate,
  tags: l.tags.map((t) => t.name),
});
export const dealRow = (d: c.DealListItem) => ({
  id: d.id,
  name: d.name,
  organization: d.organization?.name,
  contact: d.contact?.name,
  stage: d.stage.name,
  assignedTo: d.owner?.name,
  value: d.value,
  currency: d.value === null ? null : d.currency,
  probability: d.probability,
  expectedClose: d.expectedCloseDate,
});
export const taskRow = (t: c.Task) => ({
  id: t.id,
  title: t.title,
  status: t.status,
  priority: t.priority,
  dueAt: t.dueAt,
  isOverdue: t.isOverdue || null,
  assignedTo: t.assignee?.name,
  lead: t.lead,
  deal: t.deal,
});

/** Everything about one record that helps to sell. Consent, click IDs and other tracking values stay out. */
export async function recordFacts(ctx: Ctx, { type, id }: c.AiRecord) {
  switch (type) {
    case 'lead': {
      const l = await getLead(ctx, id);
      return {
        type,
        ...leadRow(l),
        email: l.email,
        phone: l.phone,
        jobTitle: l.jobTitle,
        enquiry: short(l.description, 4000),
        aiReason: l.aiReason,
        lostReason: l.lostReason,
        contact: l.contact,
        organization: l.organization,
        deals: l.deals,
        contactedAt: l.contactedAt,
        qualifiedAt: l.qualifiedAt,
        meetingAt: l.meetingAt,
        wonAt: l.wonAt,
        lostAt: l.lostAt,
        otherFields: l.customFields,
      };
    }
    case 'deal': {
      const d = await getDeal(ctx, id);
      return {
        type,
        ...dealRow(d),
        lead: d.lead,
        contact: d.contact,
        organization: d.organization,
        description: short(d.description, 4000),
        lostReason: d.lostReason,
        createdAt: d.createdAt,
        closedAt: d.closedAt,
        otherFields: d.customFields,
      };
    }
    case 'contact': {
      const p = await getContact(ctx, id);
      return {
        type,
        id,
        name: p.fullName,
        email: p.email,
        phone: p.phone,
        jobTitle: p.jobTitle,
        organization: p.organization,
        leads: p.leads.map(leadRow),
        deals: p.deals.map(dealRow),
        otherFields: p.customFields,
      };
    }
    case 'organization': {
      const o = await getOrganization(ctx, id);
      return {
        type,
        id,
        name: o.name,
        website: o.website,
        industry: o.industry,
        location: o.location,
        companySize: o.companySize,
        description: short(o.description, 4000),
        contacts: o.contacts.slice(0, 20).map((p) => ({ id: p.id, name: p.fullName, jobTitle: p.jobTitle })),
        leads: o.leads.slice(0, 20).map(leadRow),
        deals: o.deals.slice(0, 20).map(dealRow),
        otherFields: o.customFields,
      };
    }
    case 'task': {
      const t = await getTask(ctx, id);
      return { type, ...taskRow(t), description: short(t.description, 4000), createdBy: t.createdBy?.name };
    }
  }
}
export const nameOf = (facts: Awaited<ReturnType<typeof recordFacts>>) => ('name' in facts ? facts.name : facts.title);

export const parentOf = ({ type, id }: c.AiRecord): c.ParentRef => {
  if (type === 'task') throw new DomainError('VALIDATION', 'A task has no history. Use the record it belongs to.');
  return { [`${type}Id`]: id };
};

/** What happened on a record, newest first. The subject of an email is part of the email. */
export async function timelineFacts(ctx: Ctx, record: c.AiRecord) {
  const parent = parentOf(record);
  const { aiReadsMessages } = await settingsOf(ctx.db);
  const [activities, notes, tasks] = await Promise.all([
    listActivities(ctx, { ...parent, page: 1, pageSize: 30 }),
    listNotes(ctx, parent),
    parent.leadId || parent.dealId
      ? listTasks(ctx, { leadId: parent.leadId, dealId: parent.dealId, scope: 'team', page: 1, pageSize: 20 })
      : null,
  ]);
  return {
    total: activities.total,
    events: activities.data.map((a) => ({
      at: a.occurredAt,
      who: a.actor?.name ?? 'System',
      what: a.summary,
      detail:
        typeof a.data.detail === 'string' && (aiReadsMessages || !/^(email|message)\./.test(a.type))
          ? short(a.data.detail, 500)
          : null,
    })),
    notes: notes.slice(0, 15).map((n) => ({
      at: n.createdAt,
      by: n.author?.name,
      isPrivate: n.isPrivate || null,
      title: n.title,
      text: short(n.body, 1500),
    })),
    tasks: tasks?.data.map(taskRow),
  };
}

interface Said {
  at: string | null;
  from: 'customer' | 'us';
  channel: 'email' | 'whatsapp';
  subject?: string;
  text: string;
}
/** The words that are new in an email: without the earlier messages quoted below them. */
const withoutQuotes = (body: string) =>
  body
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n')
    .trim();

const fromThread = (t: c.Thread): Said[] =>
  t.messages
    .filter((m) => m.status !== 'DRAFT')
    .map((m) => ({
      at: m.sentAt,
      from: m.direction === 'INBOUND' ? 'customer' : 'us',
      channel: 'email',
      subject: m.subject,
      text: withoutQuotes(m.bodyText).slice(0, 3000),
    }));

/** The last messages that fit in one result, oldest first. */
function newest(all: Said[]): Said[] {
  const sorted = all.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '')).slice(-30);
  const room = 9000;
  return sorted.filter(
    (_, i) => sorted.slice(i).reduce((sum, m) => sum + m.text.length, 0) <= room || i === sorted.length - 1,
  );
}

export async function threadConversation(ctx: Ctx, threadId: string): Promise<Said[]> {
  const thread = await getThread(ctx, threadId);
  return (await settingsOf(ctx.db)).aiReadsMessages ? newest(fromThread(thread)) : [];
}

/** Emails and WhatsApp messages with one customer, oldest first. Null when an admin turned this off. */
export async function conversation(ctx: Ctx, parent: c.ParentRef): Promise<Said[] | null> {
  if (!(await settingsOf(ctx.db)).aiReadsMessages) return null;
  if (parent.organizationId) throw new DomainError('VALIDATION', 'Choose a lead, deal or contact');
  const threads = await listThreads(ctx, { ...parent, folder: 'inbox', page: 1, pageSize: 5 });
  const emails = await Promise.all(threads.data.map((t) => getThread(ctx, t.id)));
  const leadId = parent.leadId ?? (parent.dealId ? (await getDeal(ctx, parent.dealId)).lead?.id : null);
  // The lead behind a deal can belong to someone else.
  const chat = leadId
    ? await listMessages(ctx, leadId).then(
        (h) => h.data,
        (error: unknown) => {
          if (error instanceof DomainError) return [];
          throw error;
        },
      )
    : [];
  return newest([
    ...emails.flatMap(fromThread),
    ...chat.map((m): Said => ({
      at: m.sentAt,
      from: m.direction === 'INBOUND' ? 'customer' : 'us',
      channel: 'whatsapp',
      text: m.body,
    })),
  ]);
}
