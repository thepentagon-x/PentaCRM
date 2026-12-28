/**
 * Answers the web app's requests inside the browser, for a showcase without API and database.
 * Same addresses, checks and answers as apps/api. The visitor is always the one sample person, an admin.
 */
import * as c from '@pentacrm/contracts';
import { DomainError, conflict, forbidden, invalid, notFound } from '@pentacrm/domain/errors';
import { mayWriteFreely } from '@pentacrm/domain/contact-events';
import { normalizeEmail, normalizePhone } from '@pentacrm/domain/identity';
import { ALL_PERMISSIONS, type Permission } from '@pentacrm/domain/permissions';
import { STAGE_REQUIRABLE_FIELDS } from '@pentacrm/domain/stages';
import { z } from 'zod';
import { dealsCsv, leadsCsv, previewImport, reportCsv, runImport } from './files';
import { dashboard, report } from './insights';
import { digits, has, matches, page, sorted } from './query';
import {
  activeStages,
  callOut,
  commentOut,
  contactFull,
  contactItem,
  conversionOut,
  dealFull,
  dealItem,
  emailsOf,
  fileOut,
  find,
  leadFull,
  leadItem,
  noteOut,
  on,
  organizationFull,
  organizationItem,
  personRef,
  ref,
  taskOut,
  threadFull,
  threadItem,
  userOut,
} from './records';
import { change, open, type ActivityRow, type Db, type Links } from './store';
import {
  archive,
  assignLead,
  audit,
  convertLead,
  createDeal,
  createLead,
  createTask,
  given,
  isConnected,
  links,
  log,
  moveDeal,
  moveLead,
  newContact,
  newId,
  newOrganization,
  notify,
  now,
  remove,
  resolveDuplicate,
  saveCustom,
  sendEmail,
  stamp,
  updateDeal,
  updateLead,
  updateTask,
  upload,
  type Act,
  type Kind,
} from './work';

interface Upload {
  fields: Record<string, string>;
  file: { name: string; type: string; bytes: Uint8Array } | null;
}
interface Input<Q, B> {
  x: Act;
  db: Db;
  /** The parts of the address that stand for something, in their order. */
  p: [string, string];
  q: Q;
  body: B;
  file: Upload | null;
}
interface Route {
  method: string;
  path: RegExp;
  run: (x: Act, p: [string, string], query: unknown, body: unknown) => unknown;
}
const routes: Route[] = [];
/** The first address that fits wins, so fixed names are added before the ones with an id. */
function add<Q = undefined, B = undefined>(
  route: string,
  spec: { query?: z.ZodType<Q>; body?: z.ZodType<B> },
  run: (input: Input<Q, B>) => unknown,
) {
  const [method = '', path = ''] = route.split(' ');
  routes.push({
    method,
    path: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`),
    run: (x, p, query, body) =>
      run({
        x,
        db: x.db,
        p,
        q: spec.query?.parse(query) as Q,
        body: spec.body?.parse(body ?? {}) as B,
        file: body && typeof body === 'object' && 'file' in body ? (body as Upload) : null,
      }),
  });
}
const NOT_HERE = 'This is not part of the showcase. It works in the full product.';
const notHere = () => {
  throw conflict(NOT_HERE);
};
const list = <T>(data: T[]) => ({ data });
const byName = <T extends { name: string }>(rows: T[]) => [...rows].sort((a, b) => a.name.localeCompare(b.name));
const newest = <T>(rows: T[], at: (row: T) => string) => [...rows].sort((a, b) => at(b).localeCompare(at(a)));
const without = <T extends { id: string }>(rows: T[], id: string, what: string) => {
  find(rows, id, what);
  return rows.filter((r) => r.id !== id);
};
const isMe = (db: Db, id: string | null) => id === db.meId;
function assertFree(rows: { id: string; name: string }[], id: string | null, name: string, what: string) {
  if (rows.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase()))
    throw conflict(`Another ${what} already uses this name`, { fields: { name: 'Already in use' } });
}
function assertParent(db: Db, parent: Partial<Record<keyof Links, string | null>>) {
  if (parent.leadId) find(db.leads, parent.leadId, 'Lead');
  if (parent.dealId) find(db.deals, parent.dealId, 'Deal');
  if (parent.contactId) find(db.contacts, parent.contactId, 'Contact');
  if (parent.organizationId) find(db.organizations, parent.organizationId, 'Organization');
}

// ───────────── The visitor ─────────────

const me = (db: Db): c.Me => {
  const user = find(db.users, db.meId, 'User');
  const role = find(db.roles, user.roleId, 'Role');
  const { name, defaultCurrency, defaultCountry, timezone } = db.settings;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    automatedEmail: user.automatedEmail,
    appearance: db.appearance,
    role: { id: role.id, key: role.key, name: role.name },
    permissions: role.permissions,
    workspace: { name, defaultCurrency, defaultCountry, timezone, demoMode: true },
  };
};
add('GET /auth/me', {}, ({ db }) => me(db));
add('PATCH /auth/me', { body: c.profileInput }, ({ db, body }) => {
  const phone = body.phone && normalizePhone(body.phone, db.settings.defaultCountry);
  if (body.phone && !phone)
    throw invalid('Check the phone number', { fields: { phone: 'Enter a valid phone number' } });
  const user = find(db.users, db.meId, 'User');
  if (body.phone !== undefined) user.phone = phone || null;
  user.automatedEmail = body.automatedEmail ?? user.automatedEmail;
  db.appearance = body.appearance ?? db.appearance;
  return me(db);
});
add('POST /auth/logout', {}, () => ({ ok: true }));
for (const path of ['login', 'forgot-password', 'set-password', 'change-password'])
  add(`POST /auth/${path}`, {}, notHere);

// ───────────── Leads and deals ─────────────

interface Search {
  search?: string;
  filter?: c.FilterGroup;
  archived?: boolean;
}
function leadsFor(db: Db, q: Search) {
  const s = q.search?.trim() ?? '';
  const number = /^(l-)?\d{1,9}$/i.test(s) ? Number(digits(s)) : null;
  return db.leads.filter(
    (l) =>
      !!l.archivedAt === !!q.archived &&
      matches(c.LEAD_FIELDS, q.filter, l) &&
      (!s ||
        [l.fullName, l.email, l.company].some((v) => has(v, s)) ||
        (digits(s).length >= 4 && digits(l.phone).includes(digits(s))) ||
        l.number === number),
  );
}
function dealsFor(db: Db, q: Search) {
  const s = q.search?.trim() ?? '';
  const number = /^(d-)?\d{1,9}$/i.test(s) ? Number(digits(s)) : null;
  return db.deals.filter(
    (d) =>
      !!d.archivedAt === !!q.archived &&
      matches(c.DEAL_FIELDS, q.filter, d) &&
      (!s ||
        [d.name, ref(db.organizations, d.organizationId)?.name, personRef(db.contacts, d.contactId)?.name].some((v) =>
          has(v, s),
        ) ||
        d.number === number),
  );
}
function board<T extends { stageId: string; boardRank: number }, R>(
  stages: Parameters<typeof activeStages>[0],
  rows: T[],
  perStage: number,
  value: (row: T) => number | null,
  out: (row: T) => R,
) {
  return {
    columns: activeStages(stages).map((stage) => {
      const mine = rows.filter((r) => r.stageId === stage.id).sort((a, b) => a.boardRank - b.boardRank);
      return {
        stage,
        total: mine.length,
        totalValue: mine.reduce((sum, r) => sum + (value(r) ?? 0), 0),
        items: mine.slice(0, perStage).map(out),
      };
    }),
  };
}

add('GET /leads', { query: c.leadListQuery }, ({ db, q }) =>
  page(sorted(leadsFor(db, q), q.sort), q, (l) => leadItem(db, l)),
);
add('GET /leads/board', { query: c.boardQuery }, ({ db, q }) =>
  board(
    db.leadStages,
    leadsFor(db, q),
    q.perStage,
    (l) => l.dealValue,
    (l) => leadItem(db, l),
  ),
);
add('POST /leads', { body: c.createLeadInput }, ({ x, db, body }) => leadFull(db, createLead(x, body)));
add('POST /leads/bulk', { body: c.bulkLeadInput }, ({ x, db, body }) => {
  const failed: { id: string; message: string }[] = [];
  let updated = 0;
  for (const id of new Set(body.ids)) {
    try {
      if (body.action === 'assign') assignLead(x, id, body.ownerId);
      else if (body.action === 'move') moveLead(x, id, { stageId: body.stageId });
      else if (body.action === 'update') {
        const { addTags, ...changes } = body.changes;
        const mine = find(db.leads, id, 'Lead').tagIds;
        const names = db.tags.filter((t) => mine.includes(t.id)).map((t) => t.name);
        updateLead(x, id, { ...changes, ...(addTags?.length ? { tags: [...names, ...addTags] } : {}) });
      } else archive(x, 'lead', id, body.action === 'archive');
      updated++;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      failed.push({ id, message: error.message });
    }
  }
  return { updated, failed };
});
add('GET /leads/:id', {}, ({ db, p: [id] }) => leadFull(db, find(db.leads, id, 'Lead')));
add('PATCH /leads/:id', { body: c.updateLeadInput }, ({ x, db, p: [id], body }) =>
  leadFull(db, updateLead(x, id, body)),
);
add('POST /leads/:id/stage', { body: c.moveInput }, ({ x, db, p: [id], body }) => leadFull(db, moveLead(x, id, body)));
add('POST /leads/:id/convert', { body: c.convertLeadInput }, ({ x, db, p: [id], body }) => {
  assertParent(db, { contactId: body.contactId, organizationId: body.organizationId });
  return dealFull(db, convertLead(x, id, body));
});
add('GET /duplicates', { query: c.pageQuery }, ({ db, q }) => {
  const rows = db.duplicates.flatMap((d) => {
    const lead = db.leads.find((l) => l.id === d.leadId && !l.archivedAt);
    const existing = db.leads.find((l) => l.id === d.existingLeadId && !l.archivedAt);
    return lead && existing && d.status === 'PENDING' ? [{ d, lead, existing }] : [];
  });
  return page(rows, q, ({ d, lead, existing }) => ({
    id: d.id,
    lead: leadItem(db, lead),
    existing: leadItem(db, existing),
    reasons: d.reasons,
    status: d.status,
    createdAt: d.createdAt,
  }));
});
add('POST /duplicates/:id/resolve', { body: c.resolveDuplicateInput }, ({ x, p: [id], body }) =>
  resolveDuplicate(x, id, body.action),
);

add('GET /deals', { query: c.dealListQuery }, ({ db, q }) =>
  page(sorted(dealsFor(db, q), q.sort), q, (d) => dealItem(db, d)),
);
add('GET /deals/board', { query: c.boardQuery }, ({ db, q }) =>
  board(
    db.dealStages,
    dealsFor(db, q),
    q.perStage,
    (d) => d.value,
    (d) => dealItem(db, d),
  ),
);
add('POST /deals', { body: c.createDealInput }, ({ x, db, body }) => {
  assertParent(db, { contactId: body.contactId, organizationId: body.organizationId });
  return dealFull(db, createDeal(x, body));
});
add('GET /deals/:id', {}, ({ db, p: [id] }) => dealFull(db, find(db.deals, id, 'Deal')));
add('PATCH /deals/:id', { body: c.updateDealInput }, ({ x, db, p: [id], body }) => {
  assertParent(db, { contactId: body.contactId, organizationId: body.organizationId });
  return dealFull(db, updateDeal(x, id, body));
});
add('POST /deals/:id/stage', { body: c.moveInput }, ({ x, db, p: [id], body }) => dealFull(db, moveDeal(x, id, body)));

// ───────────── Contacts and organizations ─────────────

add('GET /contacts', { query: c.contactListQuery }, ({ db, q }) => {
  const s = q.search ?? '';
  const rows = db.contacts.filter(
    (r) =>
      !!r.archivedAt === !!q.archived &&
      (!q.organizationId || r.organizationId === q.organizationId) &&
      matches(c.CONTACT_FIELDS, q.filter, r) &&
      (!s ||
        [r.fullName, r.email, ref(db.organizations, r.organizationId)?.name].some((v) => has(v, s)) ||
        (digits(s).length >= 4 && digits(r.phone).includes(digits(s)))),
  );
  return page(sorted(rows, q.sort), q, (r) => contactItem(db, r));
});
const checkContact = (db: Db, input: { email?: string | null; organizationId?: string | null }) => {
  assertParent(db, { organizationId: input.organizationId });
  if (input.email && !normalizeEmail(input.email))
    throw invalid('Check the email address', { fields: { email: 'Enter a valid email address' } });
};
add('POST /contacts', { body: c.contactInput }, ({ x, db, body: { customFields, ...fields } }) => {
  checkContact(db, fields);
  const contact = newContact({ ...given(fields), fullName: fields.fullName });
  saveCustom(x, 'CONTACT', contact, customFields, true);
  db.contacts.unshift(contact);
  log(x, 'contact.created', 'added this contact', { contactId: contact.id });
  audit(x, 'contact.created', contact.id);
  return contactFull(db, contact);
});
add('GET /contacts/:id', {}, ({ db, p: [id] }) => contactFull(db, find(db.contacts, id, 'Contact')));
add('PATCH /contacts/:id', { body: c.contactPatch }, ({ x, db, p: [id], body: { customFields, ...fields } }) => {
  checkContact(db, fields);
  const contact = find(db.contacts, id, 'Contact');
  saveCustom(x, 'CONTACT', contact, customFields, false);
  Object.assign(contact, given(fields), { updatedAt: now() });
  log(x, 'contact.updated', 'updated the details', { contactId: id });
  audit(x, 'contact.updated', id, { fields: Object.keys(given(fields)) });
  return contactFull(db, contact);
});
add('GET /organizations', { query: c.organizationListQuery }, ({ db, q }) => {
  const s = q.search ?? '';
  const rows = db.organizations.filter(
    (o) =>
      !!o.archivedAt === !!q.archived &&
      matches(c.ORGANIZATION_FIELDS, q.filter, o) &&
      (!s || [o.name, o.industry, o.location].some((v) => has(v, s))),
  );
  return page(sorted(rows, q.sort), q, (o) => organizationItem(db, o));
});
add('POST /organizations', { body: c.organizationInput }, ({ x, db, body: { customFields, ...fields } }) => {
  assertFree(db.organizations, null, fields.name, 'organization');
  const organization = { ...newOrganization({ name: fields.name }), ...given(fields) };
  saveCustom(x, 'ORGANIZATION', organization, customFields, true);
  db.organizations.unshift(organization);
  log(x, 'organization.created', 'added this organization', { organizationId: organization.id });
  audit(x, 'organization.created', organization.id);
  return organizationFull(db, organization);
});
add('GET /organizations/:id', {}, ({ db, p: [id] }) =>
  organizationFull(db, find(db.organizations, id, 'Organization')),
);
add(
  'PATCH /organizations/:id',
  { body: c.organizationPatch },
  ({ x, db, p: [id], body: { customFields, ...fields } }) => {
    const organization = find(db.organizations, id, 'Organization');
    if (fields.name) assertFree(db.organizations, id, fields.name, 'organization');
    saveCustom(x, 'ORGANIZATION', organization, customFields, false);
    Object.assign(organization, given(fields), { updatedAt: now() });
    log(x, 'organization.updated', 'updated the details', { organizationId: id });
    audit(x, 'organization.updated', id, { fields: Object.keys(given(fields)) });
    return organizationFull(db, organization);
  },
);
for (const kind of ['lead', 'deal', 'contact', 'organization'] as Kind[]) {
  add(`DELETE /${kind}s/:id`, {}, ({ x, p: [id] }) => remove(x, kind, id));
  add(`POST /${kind}s/:id/archive`, {}, ({ x, p: [id] }) => archive(x, kind, id, true));
  add(`POST /${kind}s/:id/restore`, {}, ({ x, p: [id] }) => archive(x, kind, id, false));
}

// ───────────── Tasks ─────────────

add('GET /tasks', { query: c.taskListQuery }, ({ db, q }) => {
  const isOnRecord = !!(q.leadId ?? q.dealId);
  const rows = db.tasks
    .filter(
      (t) =>
        (q.scope !== 'mine' || isOnRecord || isMe(db, t.assigneeId)) &&
        (q.scope !== 'overdue' || taskOut(db, t).isOverdue) &&
        (!q.status || t.status === q.status) &&
        (!q.priority || t.priority === q.priority) &&
        (!q.assigneeId || t.assigneeId === q.assigneeId) &&
        (!q.leadId || t.leadId === q.leadId) &&
        (!q.dealId || t.dealId === q.dealId) &&
        (!q.search || has(t.title, q.search)),
    )
    // Open first, by due date. Finished ones follow, the latest on top.
    .sort((a, b) =>
      a.completedAt || b.completedAt
        ? (b.completedAt ?? '9').localeCompare(a.completedAt ?? '9')
        : (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'),
    );
  return page(rows, q, (t) => taskOut(db, t));
});
add('POST /tasks', { body: c.createTaskInput }, ({ x, db, body }) => taskOut(db, createTask(x, body)));
add('GET /tasks/:id', {}, ({ db, p: [id] }) => taskOut(db, find(db.tasks, id, 'Task')));
add('PATCH /tasks/:id', { body: c.updateTaskInput }, ({ x, db, p: [id], body }) => {
  assertParent(db, { leadId: body.leadId, dealId: body.dealId });
  return taskOut(db, updateTask(x, id, body));
});
add('DELETE /tasks/:id', {}, ({ x, db, p: [id] }) => {
  db.tasks = without(db.tasks, id, 'Task');
  audit(x, 'task.deleted', id);
});

// ───────────── Notes, comments, calls, files, timeline ─────────────

const recordOf = (db: Db, a: ActivityRow): c.Activity['record'] => {
  const lead = personRef(db.leads, a.leadId);
  const deal = ref(db.deals, a.dealId);
  const contact = personRef(db.contacts, a.contactId);
  const organization = ref(db.organizations, a.organizationId);
  if (lead) return { type: 'lead', ...lead };
  if (deal) return { type: 'deal', ...deal };
  if (contact) return { type: 'contact', ...contact };
  return organization && { type: 'organization', ...organization };
};
const optionalParent = z.object({
  leadId: c.id.optional(),
  dealId: c.id.optional(),
  contactId: c.id.optional(),
  organizationId: c.id.optional(),
});
add('GET /activities', { query: c.activityQuery.extend(optionalParent.shape) }, ({ db, q }) => {
  const { page: at, pageSize, type, ...parent } = q;
  assertParent(db, parent);
  const mine = on(db, parent);
  const rows = db.activities.filter(
    (a) => mine(a) && (!a.isPrivate || isMe(db, a.actorId)) && (!type || a.type.startsWith(type)),
  );
  return page(
    newest(rows, (a) => a.occurredAt),
    { page: at, pageSize },
    (a) => ({
      id: a.id,
      type: a.type,
      summary: a.summary,
      data: a.data,
      actor: ref(db.users, a.actorId),
      record: recordOf(db, a),
      occurredAt: a.occurredAt,
    }),
  );
});
/** The timeline quotes notes and comments, so a change must reach the quote as well. */
const quoteOf = (db: Db, id: string) => db.activities.find((a) => a.data.refId === id);

add('GET /notes', { query: c.parentQuery }, ({ db, q }) => {
  assertParent(db, q);
  const rows = db.notes.filter(on(db, q)).filter((n) => !n.isPrivate || isMe(db, n.authorId));
  return list(newest(rows, (n) => n.createdAt).map((n) => noteOut(db, n)));
});
add('POST /notes', { body: c.noteInput }, ({ x, db, body }) => {
  assertParent(db, body);
  const { title, body: text, isPrivate } = body;
  const note = { ...stamp(), ...links(body), title: title ?? null, body: text, isPrivate, authorId: x.userId };
  db.notes.unshift(note);
  const more = { detail: isPrivate ? null : text, refId: note.id, isPrivate };
  log(x, 'note.created', isPrivate ? 'added a private note' : 'added a note', links(body), more);
  return noteOut(db, note);
});
const myNote = (db: Db, id: string) => {
  const note = find(db.notes, id, 'Note');
  if (!isMe(db, note.authorId)) throw forbidden('Only the author can change this note');
  return note;
};
add('PATCH /notes/:id', { body: c.notePatch }, ({ db, p: [id], body }) => {
  const note = Object.assign(myNote(db, id), given(body), { updatedAt: now() });
  const quote = quoteOf(db, id);
  if (quote) {
    quote.isPrivate = note.isPrivate;
    quote.data = { refId: id, ...(note.isPrivate ? {} : { detail: note.body.slice(0, 500) }) };
  }
  return noteOut(db, note);
});
add('DELETE /notes/:id', {}, ({ db, p: [id] }) => {
  myNote(db, id);
  const quote = quoteOf(db, id);
  if (quote) quote.data = {};
  db.notes = without(db.notes, id, 'Note');
});

add('GET /comments', { query: c.parentQuery }, ({ db, q }) => {
  assertParent(db, q);
  return list(newest(db.comments.filter(on(db, q)), (r) => r.createdAt).map((r) => commentOut(db, r)));
});
add('POST /comments', { body: c.commentInput }, ({ x, db, body }) => {
  assertParent(db, body);
  const comment = {
    id: newId(),
    createdAt: now(),
    authorId: x.userId,
    body: body.body,
    leadId: body.leadId ?? null,
    dealId: body.dealId ?? null,
    mentionIds: body.mentionIds.filter((id) => db.users.some((u) => u.id === id && u.status === 'ACTIVE')),
  };
  db.comments.unshift(comment);
  const { leadId, dealId } = comment;
  log(x, 'comment.created', 'commented', { leadId, dealId }, { detail: body.body, refId: comment.id });
  for (const id of comment.mentionIds)
    notify(
      x,
      id,
      'comment.mention',
      `${me(db).name} mentioned you in a comment`,
      leadId ? `/leads/${leadId}` : `/deals/${dealId}`,
    );
  return commentOut(db, comment);
});
add('DELETE /comments/:id', {}, ({ db, p: [id] }) => {
  if (!isMe(db, find(db.comments, id, 'Comment').authorId)) throw forbidden('Only the author can delete this comment');
  const quote = quoteOf(db, id);
  if (quote) quote.data = {};
  db.comments = without(db.comments, id, 'Comment');
});

add('GET /calls', { query: c.parentQuery }, ({ db, q }) => {
  assertParent(db, q);
  return list(newest(db.calls.filter(on(db, q)), (r) => r.startedAt).map((r) => callOut(db, r)));
});
const newCall = (x: Act, values: Partial<Db['calls'][number]>): Db['calls'][number] => ({
  id: newId(),
  direction: 'OUTBOUND',
  status: 'COMPLETED',
  fromNumber: null,
  toNumber: null,
  durationSec: 0,
  startedAt: now(),
  summary: null,
  provider: 'manual',
  userId: x.userId,
  leadId: null,
  dealId: null,
  contactId: null,
  ...values,
});
add('POST /calls', { body: c.callInput }, ({ x, db, body }) => {
  assertParent(db, { leadId: body.leadId, dealId: body.dealId });
  if (body.startedAt && Date.parse(body.startedAt) > Date.now() + 60_000)
    throw invalid('A call cannot be logged before it happens', {
      fields: { startedAt: 'Choose a time that has passed' },
    });
  const { phoneNumber, direction, status, durationSec, summary, startedAt, leadId = null, dealId = null } = body;
  const number = phoneNumber ?? null;
  const call = newCall(x, {
    direction,
    status,
    durationSec,
    summary: summary ?? null,
    startedAt: startedAt ? new Date(startedAt).toISOString() : now(),
    fromNumber: direction === 'INBOUND' ? number : null,
    toNumber: direction === 'INBOUND' ? null : number,
    leadId,
    dealId,
  });
  db.calls.unshift(call);
  log(x, 'call.logged', 'logged a call', { leadId, dealId }, { detail: summary });
  return { id: call.id };
});
add('POST /calls/start', { body: c.startCallInput }, ({ x, db, body }) => {
  assertParent(db, body);
  if (!isConnected(db, 'telephony'))
    throw conflict('Phone calls are not connected. An admin can set them up in Integrations.');
  const { phone } = me(db);
  if (!phone) throw conflict('Add your phone number in your profile first. It rings before the customer’s does.');
  const deal = db.deals.find((d) => d.id === body.dealId);
  const toNumber = [
    db.leads.find((l) => l.id === body.leadId),
    db.contacts.find((r) => r.id === (body.contactId ?? deal?.contactId)),
    db.leads.find((l) => l.id === deal?.leadId),
  ].find((r) => r?.phone)?.phone;
  if (!toNumber) throw invalid('This record has no valid phone number');
  const { leadId = null, dealId = null } = body;
  const contactId = leadId || dealId ? null : (body.contactId ?? null);
  const call = newCall(x, {
    provider: 'demo',
    fromNumber: phone,
    toNumber,
    durationSec: 95,
    leadId,
    dealId,
    contactId,
  });
  db.calls.unshift(call);
  log(x, 'call.logged', 'called them', { leadId, dealId, contactId });
  return { id: call.id };
});

/** The browser keeps only a few megabytes for a site, and a file grows by a third when it is stored. */
const MAX_FILE = 500_000;
add('GET /attachments', { query: c.parentQuery }, ({ db, q }) => {
  assertParent(db, q);
  return list(newest(db.attachments.filter(on(db, q)), (f) => f.createdAt).map((f) => fileOut(db, f)));
});
add('POST /attachments', {}, ({ x, db, file: sent }) => {
  if (!sent?.file) throw invalid('Choose a file');
  const { name, type, bytes } = sent.file;
  if (bytes.length === 0) throw invalid('This file is empty');
  if (bytes.length > MAX_FILE) throw invalid('Files in the showcase can be up to 500 KB. The product takes 20 MB.');
  const parent = links(optionalParent.parse(sent.fields));
  assertParent(db, parent);
  const file: Db['attachments'][number] = {
    ...parent,
    id: newId(),
    fileName: name.split(/[\\/]/).pop()?.slice(-200) || 'file',
    contentType: type || 'application/octet-stream',
    sizeBytes: bytes.length,
    uploadedById: db.meId,
    createdAt: now(),
    emailId: null,
    content: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')),
  };
  db.attachments.unshift(file);
  if (Object.values(parent).some(Boolean)) log(x, 'file.added', 'attached a file', parent, { detail: file.fileName });
  return fileOut(db, file);
});
add('DELETE /attachments/:id', {}, ({ db, p: [id] }) => {
  db.attachments = without(db.attachments, id, 'File');
});

// ───────────── Menus, search, views, notifications ─────────────

const named = (rows: { id: string; name: string }[]) => byName(rows.map(({ id, name }) => ({ id, name })));
add('GET /lookups', {}, ({ db }): c.Lookups => ({
  users: named(db.users.filter((u) => u.status === 'ACTIVE')),
  leadStages: activeStages(db.leadStages),
  dealStages: activeStages(db.dealStages),
  sources: named(db.sources.filter((s) => s.isActive)),
  campaigns: named(db.campaigns),
  tags: byName(db.tags),
  organizations: named(db.organizations.filter((o) => !o.archivedAt)),
  customFields: db.customFields.filter((f) => f.isActive).sort((a, b) => a.position - b.position),
}));
add('GET /search', { query: c.searchQuery }, ({ db, q: { q } }) => {
  const isPhone = (v: string | null) => digits(q).length >= 4 && digits(v).includes(digits(q));
  const top = <T extends { updatedAt: string }>(rows: T[], n = 5) => newest(rows, (r) => r.updatedAt).slice(0, n);
  const live = <T extends { archivedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.archivedAt);
  return list<c.SearchResult>([
    ...top(
      live(db.leads).filter((l) => [l.fullName, l.email, l.company].some((v) => has(v, q)) || isPhone(l.phone)),
      6,
    ).map((l) => ({
      type: 'lead' as const,
      id: l.id,
      title: l.fullName,
      subtitle: [l.company, find(db.leadStages, l.stageId, 'Stage').name].filter(Boolean).join(', '),
    })),
    ...top(live(db.deals).filter((d) => has(d.name, q))).map((d) => ({
      type: 'deal' as const,
      id: d.id,
      title: d.name,
      subtitle: find(db.dealStages, d.stageId, 'Stage').name,
    })),
    ...top(live(db.contacts).filter((r) => [r.fullName, r.email].some((v) => has(v, q)) || isPhone(r.phone))).map(
      (r) => ({
        type: 'contact' as const,
        id: r.id,
        title: r.fullName,
        subtitle: ref(db.organizations, r.organizationId)?.name ?? r.email,
      }),
    ),
    ...top(live(db.organizations).filter((o) => has(o.name, q))).map((o) => ({
      type: 'organization' as const,
      id: o.id,
      title: o.name,
      subtitle: o.industry,
    })),
    ...top(db.tasks.filter((t) => has(t.title, q))).map((t) => ({
      type: 'task' as const,
      id: t.id,
      title: t.title,
      subtitle: null,
    })),
  ]);
});

const viewOut = (db: Db, v: Db['views'][number]): c.SavedView => ({
  id: v.id,
  recordType: v.recordType,
  name: v.name,
  layout: v.layout,
  config: v.config,
  isShared: v.isShared,
  isPinned: v.isPinned,
  ownerId: v.ownerId,
  ownerName: ref(db.users, v.ownerId)?.name ?? '',
  canEdit: isMe(db, v.ownerId),
});
const myView = (db: Db, id: string) => {
  const view = find(db.views, id, 'View');
  if (!isMe(db, view.ownerId)) throw forbidden('Only the person who saved this view can change it');
  return view;
};
add('GET /views', { query: z.object({ recordType: c.recordType.optional() }) }, ({ db, q }) =>
  list(
    byName(db.views)
      .filter((v) => (!q.recordType || v.recordType === q.recordType) && (v.isShared || isMe(db, v.ownerId)))
      .sort((a, b) => Number(b.isPinned) - Number(a.isPinned))
      .map((v) => viewOut(db, v)),
  ),
);
add('POST /views', { body: c.savedViewInput }, ({ db, body }) => {
  const view = { ...body, id: newId(), ownerId: db.meId };
  db.views.push(view);
  return viewOut(db, view);
});
add('PATCH /views/:id', { body: c.savedViewPatch }, ({ db, p: [id], body }) =>
  viewOut(db, Object.assign(myView(db, id), given(body))),
);
add('DELETE /views/:id', {}, ({ db, p: [id] }) => {
  myView(db, id);
  db.views = without(db.views, id, 'View');
});

add('GET /notifications', { query: c.notificationQuery }, ({ db, q }) =>
  page(
    newest(
      db.notifications.filter((n) => isMe(db, n.userId) && (!q.unread || !n.readAt)),
      (n) => n.createdAt,
    ),
    q,
    ({ userId: _, ...n }) => n,
  ),
);
add('POST /notifications/read', { body: z.object({ ids: z.array(c.id).max(200).optional() }) }, ({ db, body }) => {
  for (const n of db.notifications)
    if (isMe(db, n.userId) && (!body.ids || body.ids.includes(n.id))) n.readAt ??= now();
});

// ───────────── Dashboard and reports ─────────────

add('GET /dashboard', { query: c.rangeQuery }, ({ db, q }) => dashboard(db, q));
add('GET /reports/:key', { query: c.rangeQuery }, ({ db, p: [key], q }) => report(db, c.reportKey.parse(key), q));
add('GET /report-schedules', {}, ({ db }) => list(db.schedules));
add('PUT /report-schedules/:key', { body: z.object({ frequency: c.reportFrequency.nullable() }) }, (r) => {
  const key = c.reportKey.parse(r.p[0]);
  r.db.schedules = r.db.schedules.filter((s) => s.report !== key);
  if (r.body.frequency) r.db.schedules.push({ report: key, frequency: r.body.frequency });
});

// ───────────── Email and messages ─────────────

add('GET /emails/threads', { query: c.threadListQuery }, ({ db, q }) => {
  const { leadId, dealId, contactId, search: s } = q;
  const isOnRecord = !!(leadId ?? dealId ?? contactId);
  const inFolder = (m: Db['emails'][number]) =>
    q.folder === 'inbox'
      ? m.direction === 'INBOUND'
      : q.folder === 'drafts'
        ? m.status === 'DRAFT'
        : m.direction === 'OUTBOUND' && m.status !== 'DRAFT';
  const rows = db.threads.filter((t) => {
    const messages = emailsOf(db, t);
    return (
      messages.length > 0 &&
      (isOnRecord
        ? (!leadId || t.leadId === leadId) &&
          (!dealId || t.dealId === dealId) &&
          (!contactId || t.contactId === contactId)
        : isMe(db, t.ownerId) && messages.some(inFolder)) &&
      (!q.unread || !t.isRead) &&
      (!s ||
        [t.subject, t.snippet, personRef(db.leads, t.leadId)?.name].some((v) => has(v, s)) ||
        messages.some((m) => has(m.fromAddress, s) || has(m.fromName, s)))
    );
  });
  return page(
    newest(rows, (t) => t.lastMessageAt),
    q,
    (t) => threadItem(db, t),
  );
});
add('GET /emails/threads/:id', {}, ({ db, p: [id] }) => threadFull(db, find(db.threads, id, 'Email')));
add('PATCH /emails/threads/:id', { body: z.object({ isRead: z.boolean() }) }, ({ db, p: [id], body }) => {
  const thread = find(db.threads, id, 'Email');
  if (isMe(db, thread.ownerId)) thread.isRead = body.isRead;
});
add('POST /emails', { body: c.composeInput }, ({ x, db, body }) => {
  assertParent(db, { leadId: body.leadId, dealId: body.dealId, contactId: body.contactId });
  return { threadId: sendEmail(x, body) };
});
add('DELETE /emails/:id', {}, ({ db, p: [id] }) => {
  const message = find(db.emails, id, 'Draft');
  if (message.status !== 'DRAFT') throw conflict('Only drafts can be discarded');
  for (const f of db.attachments) if (f.emailId === id) f.emailId = null;
  db.emails = without(db.emails, id, 'Draft');
  if (!db.emails.some((m) => m.threadId === message.threadId))
    db.threads = without(db.threads, message.threadId, 'Email');
});

const messageOut = (m: Db['messages'][number]): c.Message => ({
  id: m.id,
  channel: m.channel,
  direction: m.direction,
  status: m.status,
  body: m.body,
  templateName: m.templateName,
  error: m.error,
  sentAt: m.sentAt,
});
const messagesOf = (db: Db, leadId: string) => newest(db.messages, (m) => m.sentAt).filter((m) => m.leadId === leadId);
const mayWrite = (db: Db, leadId: string) => {
  const last = messagesOf(db, leadId).find((m) => m.direction === 'INBOUND');
  return mayWriteFreely(last ? new Date(last.sentAt) : null);
};
const assertWhatsApp = (db: Db) => {
  if (!isConnected(db, 'whatsapp-business'))
    throw conflict('WhatsApp is not connected. An admin can set it up in Integrations.');
};
add('GET /messages/conversations', {}, ({ db }) => {
  const latest = newest(db.messages, (m) => m.sentAt);
  return list(
    [...new Set(latest.map((m) => m.leadId))].flatMap((id): c.Conversation[] => {
      const lead = db.leads.find((l) => l.id === id && !l.archivedAt);
      const last = latest.find((m) => m.leadId === id);
      if (!lead || !last) return [];
      return [
        {
          lead: { id: lead.id, name: lead.fullName },
          phone: lead.phone,
          last: messageOut(last),
          unanswered: last.direction === 'INBOUND',
        },
      ];
    }),
  );
});
add('GET /messages', { query: z.object({ leadId: c.id }) }, ({ db, q: { leadId } }): c.MessageHistory => {
  assertParent(db, { leadId });
  return {
    data: messagesOf(db, leadId).reverse().map(messageOut),
    state: isConnected(db, 'whatsapp-business') ? 'DEMO' : 'OFF',
    mayWriteFreely: mayWrite(db, leadId),
  };
});
add('GET /messages/templates', {}, ({ db }) => {
  assertWhatsApp(db);
  return list(db.templates);
});
add('POST /messages', { body: c.sendMessageInput }, ({ x, db, body: input }) => {
  const lead = find(db.leads, input.leadId, 'Lead');
  assertWhatsApp(db);
  if (!normalizePhone(lead.phone, db.settings.defaultCountry)) throw invalid('This lead has no valid phone number');
  let { body } = input;
  if (input.template) {
    const { name, language, values } = input.template;
    const found = db.templates.find((t) => t.name === name && t.language === language);
    if (!found) throw invalid('This template no longer exists. Choose another one.');
    if (values.length !== found.variables.length) throw invalid('Fill in every gap of the template');
    body = found.body.replace(
      /\{\{\s*(\w+)\s*\}\}/g,
      (gap, key: string) => values[found.variables.indexOf(key)] ?? gap,
    );
  } else if (!mayWrite(db, lead.id))
    throw conflict('WhatsApp allows free text only within 24 hours of their last message. Send a template instead.');
  const message: Db['messages'][number] = {
    id: newId(),
    leadId: lead.id,
    channel: 'whatsapp',
    direction: 'OUTBOUND',
    status: 'DELIVERED',
    body,
    templateName: input.template?.name ?? null,
    error: null,
    sentAt: now(),
  };
  db.messages.push(message);
  log(x, 'message.sent', 'sent a WhatsApp message', { leadId: lead.id });
  audit(x, 'message.queued', message.id);
  return messageOut(message);
});

// ───────────── People ─────────────

const FAKE_LINK = 'showcase-links-do-not-work';
const linkFor = (db: Db, user: Db['users'][number]) => ({
  user: userOut(db, user),
  link: `${globalThis.location?.origin ?? ''}/set-password?token=${FAKE_LINK}`,
  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
});
const setTeams = (db: Db, id: string, teamIds: string[]) => {
  for (const teamId of teamIds) find(db.teams, teamId, 'Team');
  for (const team of db.teams) {
    const before = team.members.find((m) => m.id === id);
    team.members = team.members.filter((m) => m.id !== id);
    if (teamIds.includes(team.id)) team.members.push(before ?? { id, isLead: false });
  }
};
add('GET /users', {}, ({ db }) => {
  const order = ['INVITED', 'ACTIVE', 'DISABLED'];
  const rows = byName(db.users).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return list(rows.map((u) => userOut(db, u)));
});
add('POST /users', { body: c.inviteUserInput }, ({ x, db, body }) => {
  const role = find(db.roles, body.roleId, 'Role');
  const email = normalizeEmail(body.email);
  if (!email) throw invalid('Check the email address', { fields: { email: 'Enter a valid email address' } });
  if (db.users.some((u) => u.email === email))
    throw conflict('Someone with this email already has an account', { fields: { email: 'Already in use' } });
  const user: Db['users'][number] = {
    id: newId(),
    name: body.name,
    email,
    phone: null,
    automatedEmail: false,
    status: 'INVITED',
    roleId: role.id,
    lastLoginAt: null,
    createdAt: now(),
  };
  db.users.push(user);
  setTeams(db, user.id, body.teamIds);
  audit(x, 'user.invited', user.id, { role: role.name });
  return linkFor(db, user);
});
add('PATCH /users/:id', { body: c.userPatch }, ({ x, db, p: [id], body: { teamIds, ...fields } }) => {
  const user = find(db.users, id, 'User');
  if (fields.roleId) find(db.roles, fields.roleId, 'Role');
  const isNewRole = !!fields.roleId && fields.roleId !== user.roleId;
  if (isMe(db, id) && (isNewRole || fields.status === 'DISABLED'))
    throw conflict('Ask another admin to change your own access');
  if (fields.status === 'ACTIVE' && user.status === 'INVITED')
    throw conflict('This person has not chosen a password yet. Send them a new link instead.');
  if (teamIds) setTeams(db, id, teamIds);
  Object.assign(user, given(fields));
  audit(x, fields.status === 'DISABLED' ? 'user.disabled' : 'user.updated', id, { fields: Object.keys(given(fields)) });
  return userOut(db, user);
});
add('POST /users/:id/link', {}, ({ x, db, p: [id] }) => {
  const user = find(db.users, id, 'User');
  if (user.status === 'DISABLED') throw conflict('Turn this account on again first');
  audit(x, 'user.link_created', id);
  return linkFor(db, user);
});

const teams = (db: Db) =>
  list(
    byName(db.teams).map((t) => ({
      id: t.id,
      name: t.name,
      members: t.members.flatMap((m) => {
        const user = ref(db.users, m.id);
        return user ? [{ ...user, isLead: m.isLead }] : [];
      }),
    })),
  );
function saveTeam(x: Act, id: string | null, input: z.output<typeof c.teamInput>) {
  const { db } = x;
  assertFree(db.teams, id, input.name, 'team');
  for (const m of input.members) find(db.users, m.id, 'User');
  const team = id ? find(db.teams, id, 'Team') : { id: newId(), name: '', members: [] };
  Object.assign(team, { name: input.name, members: [...new Map(input.members.map((m) => [m.id, m])).values()] });
  if (!id) db.teams.push(team);
  audit(x, id ? 'team.updated' : 'team.created', team.id, { members: input.members.length });
  return teams(db);
}
add('GET /teams', {}, ({ db }) => teams(db));
add('POST /teams', { body: c.teamInput }, ({ x, body }) => saveTeam(x, null, body));
add('PUT /teams/:id', { body: c.teamInput }, ({ x, p: [id], body }) => saveTeam(x, id, body));
add('DELETE /teams/:id', {}, ({ x, db, p: [id] }) => {
  db.teams = without(db.teams, id, 'Team');
  audit(x, 'team.deleted', id);
});

const roleOut = (db: Db, r: Db['roles'][number]): c.Role => ({
  id: r.id,
  key: r.key,
  name: r.name,
  description: r.description,
  permissions: r.permissions,
  isSystem: r.isSystem,
  userCount: db.users.filter((u) => u.roleId === r.id).length,
});
function saveRole(x: Act, id: string | null, input: z.output<typeof c.roleInput>) {
  const { db } = x;
  if (input.permissions.some((p) => !ALL_PERMISSIONS.includes(p as Permission))) throw invalid('Unknown permission');
  const before = id ? find(db.roles, id, 'Role') : null;
  if (before?.key === 'admin') throw conflict('The Admin role always has every permission and cannot be changed');
  assertFree(db.roles, id, input.name, 'role');
  const role = before ?? {
    id: newId(),
    key: `custom_${newId().slice(0, 8)}`,
    isSystem: false,
    name: '',
    description: null,
    permissions: [],
  };
  Object.assign(role, { ...given(input), permissions: [...new Set(input.permissions)] });
  if (!before) db.roles.push(role);
  audit(x, id ? 'role.updated' : 'role.created', role.id, { name: role.name });
  return roleOut(db, role);
}
add('GET /roles', {}, ({ db }) => list(db.roles.map((r) => roleOut(db, r))));
add('POST /roles', { body: c.roleInput }, ({ x, body }) => saveRole(x, null, body));
add('PATCH /roles/:id', { body: c.roleInput }, ({ x, p: [id], body }) => saveRole(x, id, body));
add('DELETE /roles/:id', {}, ({ x, db, p: [id] }) => {
  const role = roleOut(db, find(db.roles, id, 'Role'));
  if (role.isSystem) throw conflict('Built-in roles cannot be deleted');
  if (role.userCount > 0) throw conflict('Move everyone to another role first');
  db.roles = without(db.roles, id, 'Role');
  audit(x, 'role.deleted', id, { name: role.name });
});

// ───────────── Settings ─────────────

add('GET /settings', {}, ({ db }) => db.settings);
add('PATCH /settings', { body: c.workspaceSettings.partial() }, ({ x, db, body }) => {
  audit(x, 'settings.updated', null, body);
  return Object.assign(db.settings, given(body));
});

const byPosition = <T extends { position: number }>(rows: T[]) => [...rows].sort((a, b) => a.position - b.position);
const leadStages = (db: Db) =>
  list(byPosition(db.leadStages).map((s) => ({ ...s, leadCount: db.leads.filter((l) => l.stageId === s.id).length })));
const dealStages = (db: Db) =>
  list(byPosition(db.dealStages).map((s) => ({ ...s, dealCount: db.deals.filter((d) => d.stageId === s.id).length })));
/** New records always need one active, open stage to start in. */
function checkStage(
  rows: (c.StageSummary & { isDefault: boolean })[],
  id: string | null,
  input: { name: string; category: string; isDefault: boolean; isActive: boolean },
  what: 'leads' | 'deals',
) {
  const before = id ? find(rows, id, 'Stage') : null;
  assertFree(rows, id, input.name, 'stage');
  if (before?.isDefault && (!input.isDefault || !input.isActive))
    throw conflict(`New ${what} start in this stage. Make another stage the default first.`);
  if (input.isDefault && (input.category !== 'OPEN' || !input.isActive))
    throw invalid(`New ${what} must start in an active, open stage`);
  if (input.isDefault) for (const s of rows) s.isDefault = false;
}
function saveLeadStage(x: Act, id: string | null, input: z.output<typeof c.leadStageInput>) {
  const { db } = x;
  if (input.requiredFields.some((f) => !Object.hasOwn(STAGE_REQUIRABLE_FIELDS, f)))
    throw invalid('That field cannot be required for a stage');
  for (const target of input.allowedStageIds) find(db.leadStages, target, 'Stage');
  checkStage(db.leadStages, id, input, 'leads');
  if (input.metricKey) for (const s of db.leadStages) if (s.metricKey === input.metricKey) s.metricKey = null;
  const stageId = id ?? newId();
  const values = { ...input, allowedStageIds: [...new Set(input.allowedStageIds)].filter((t) => t !== stageId) };
  if (id) Object.assign(find(db.leadStages, id, 'Stage'), values);
  else db.leadStages.push({ ...values, id: stageId, position: db.leadStages.length });
  audit(x, id ? 'lead_stage.updated' : 'lead_stage.created', stageId, { name: input.name });
  return leadStages(db);
}
function saveDealStage(x: Act, id: string | null, input: z.output<typeof c.dealStageInput>) {
  const { db } = x;
  checkStage(db.dealStages, id, input, 'deals');
  const stageId = id ?? newId();
  if (id) Object.assign(find(db.dealStages, id, 'Stage'), input);
  else db.dealStages.push({ ...input, id: stageId, position: db.dealStages.length });
  audit(x, id ? 'deal_stage.updated' : 'deal_stage.created', stageId, { name: input.name });
  return dealStages(db);
}
for (const kind of ['lead', 'deal'] as const) {
  add(`PUT /${kind}-stages/order`, { body: c.reorderInput }, ({ x, db, body: { ids } }) => {
    const rows = kind === 'lead' ? db.leadStages : db.dealStages;
    if (new Set(ids).size !== rows.length || !rows.every((s) => ids.includes(s.id)))
      throw conflict('The stages have changed. Reload and try again.');
    for (const s of rows) s.position = ids.indexOf(s.id);
    audit(x, `${kind}_stage.reordered`, null);
  });
  add(`DELETE /${kind}-stages/:id`, {}, ({ x, db, p: [id] }) => {
    const stage = find<{ id: string; name: string; isDefault: boolean }>(
      kind === 'lead' ? db.leadStages : db.dealStages,
      id,
      'Stage',
    );
    if (stage.isDefault) throw conflict('Make another stage the default first');
    const records = kind === 'lead' ? db.leads : db.deals;
    if (records.some((r) => r.stageId === id))
      throw conflict(`"${stage.name}" has been used, so it cannot be deleted. Switch it off instead.`);
    if (kind === 'lead') {
      db.leadStages = without(db.leadStages, id, 'Stage');
      for (const s of db.leadStages) s.allowedStageIds = s.allowedStageIds.filter((t) => t !== id);
    } else db.dealStages = without(db.dealStages, id, 'Stage');
    audit(x, `${kind}_stage.deleted`, id, { name: stage.name });
  });
}
add('GET /lead-stages', {}, ({ db }) => leadStages(db));
add('POST /lead-stages', { body: c.leadStageInput }, ({ x, body }) => saveLeadStage(x, null, body));
add('PUT /lead-stages/:id', { body: c.leadStageInput }, ({ x, p: [id], body }) => saveLeadStage(x, id, body));
add('GET /deal-stages', {}, ({ db }) => dealStages(db));
add('POST /deal-stages', { body: c.dealStageInput }, ({ x, body }) => saveDealStage(x, null, body));
add('PUT /deal-stages/:id', { body: c.dealStageInput }, ({ x, p: [id], body }) => saveDealStage(x, id, body));

add('GET /custom-fields', {}, ({ db }) => {
  const order = c.recordType.options;
  const rows = byPosition(db.customFields);
  return list(rows.sort((a, b) => order.indexOf(a.recordType) - order.indexOf(b.recordType)));
});
add('POST /custom-fields', { body: c.customFieldInput }, ({ x, db, body }) => {
  const base =
    body.label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'field';
  const taken = db.customFields.filter((f) => f.recordType === body.recordType);
  let key = base;
  for (let n = 2; taken.some((f) => f.key === key); n++) key = `${base}_${n}`;
  const field = { ...body, id: newId(), key, position: taken.length };
  db.customFields.push(field);
  audit(x, 'custom_field.created', field.id, { label: field.label });
  return field;
});
add('PATCH /custom-fields/:id', { body: c.customFieldPatch }, ({ x, db, p: [id], body }) => {
  const field = find(db.customFields, id, 'Field');
  if (field.type === 'SELECT' && body.options?.length === 0)
    throw invalid('Add at least one option', { fields: { options: 'Add at least one option' } });
  audit(x, 'custom_field.updated', id, { fields: Object.keys(given(body)) });
  return Object.assign(field, given(body));
});

function saveSource(x: Act, id: string | null, input: z.output<typeof c.sourceInput>) {
  const { db } = x;
  assertFree(db.sources, id, input.name, 'source');
  const source = id ? find(db.sources, id, 'Source') : { id: newId(), key: `custom_${newId().slice(0, 8)}`, ...input };
  Object.assign(source, input);
  if (!id) db.sources.push(source);
  audit(x, id ? 'source.updated' : 'source.created', source.id, input);
  return source;
}
add('GET /sources', {}, ({ db }) => list(byName(db.sources)));
add('POST /sources', { body: c.sourceInput }, ({ x, body }) => saveSource(x, null, body));
add('PUT /sources/:id', { body: c.sourceInput }, ({ x, p: [id], body }) => saveSource(x, id, body));

const campaignOut = (db: Db, r: Db['campaigns'][number]): c.Campaign => ({
  id: r.id,
  name: r.name,
  platform: r.platform,
  externalId: r.externalId,
  budget: r.budget,
  leadCount: db.leads.filter((l) => l.campaignId === r.id).length,
});
function saveCampaign(x: Act, id: string | null, input: z.output<typeof c.campaignInput>) {
  const { db } = x;
  const same = db.campaigns.filter((r) => r.platform === input.platform);
  assertFree(same, id, input.name, 'campaign on this platform');
  const before = id ? find(db.campaigns, id, 'Campaign') : null;
  const campaign = Object.assign(before ?? { id: newId(), externalId: null, budget: null }, {
    name: input.name,
    platform: input.platform,
    ...given({ externalId: input.externalId, budget: input.budget }),
  }) as Db['campaigns'][number];
  if (!before) db.campaigns.push(campaign);
  audit(x, id ? 'campaign.updated' : 'campaign.created', campaign.id, { name: campaign.name });
  return campaignOut(db, campaign);
}
add('GET /campaigns', { query: c.pageQuery }, ({ db, q }) => page(byName(db.campaigns), q, (r) => campaignOut(db, r)));
add('POST /campaigns', { body: c.campaignInput }, ({ x, body }) => saveCampaign(x, null, body));
add('PUT /campaigns/:id', { body: c.campaignInput }, ({ x, p: [id], body }) => saveCampaign(x, id, body));

add('GET /audit', { query: c.auditQuery }, ({ db, q }) =>
  page(
    db.audit.filter((a) => (!q.entityType || a.entityType === q.entityType) && (!q.actorId || a.actorId === q.actorId)),
    q,
    ({ actorId, ...a }) => ({ ...a, actor: ref(db.users, actorId) }),
  ),
);

// ───────────── Forms, conversions, automations, import ─────────────

const CORE = ['fullName', 'email', 'phone', 'company', 'jobTitle', 'description'];
function saveForm(x: Act, id: string | null, input: z.output<typeof c.leadFormInput>) {
  const { db } = x;
  const custom = db.customFields.filter((f) => f.recordType === 'LEAD' && f.isActive).map((f) => `cf_${f.key}`);
  const known = new Set([...CORE, ...custom, ...Object.keys(c.attributionInput.shape)]);
  const seen = new Set<string>();
  for (const field of input.fields) {
    if (!known.has(field.key)) throw invalid(`“${field.label}” does not match a lead field`);
    if (seen.has(field.key)) throw invalid(`“${field.label}” is in the form twice`);
    seen.add(field.key);
  }
  const values = {
    ...input,
    allowedOrigins: [...new Set(input.allowedOrigins.map((a) => new URL(a).origin))],
    redirectUrl: input.redirectUrl ?? null,
    defaultOwnerId: input.defaultOwnerId ?? null,
    updatedAt: now(),
  };
  const form: c.LeadForm = id
    ? Object.assign(find(db.forms, id, 'Form'), values)
    : { ...values, id: newId(), publicKey: `form_${newId().slice(0, 8)}`, status: 'DRAFT', submissionCount: 0 };
  if (!id) db.forms.unshift(form);
  audit(x, id ? 'form.updated' : 'form.created', form.id);
  return form;
}
add('GET /forms', {}, ({ db }) => list(db.forms));
add('POST /forms', { body: c.leadFormInput }, ({ x, body }) => saveForm(x, null, body));
add('GET /forms/:id', {}, ({ db, p: [id] }) => find(db.forms, id, 'Form'));
add('PUT /forms/:id', { body: c.leadFormInput }, ({ x, p: [id], body }) => saveForm(x, id, body));
add('DELETE /forms/:id', {}, ({ x, db, p: [id] }) => {
  db.forms = without(db.forms, id, 'Form');
  audit(x, 'form.deleted', id);
});
for (const [action, status] of [
  ['publish', 'PUBLISHED'],
  ['disable', 'DISABLED'],
] as const)
  add(`POST /forms/:id/${action}`, {}, ({ x, db, p: [id] }) => {
    const form = find(db.forms, id, 'Form');
    if (status === 'PUBLISHED' && !form.fields.some((f) => f.key === 'email' || f.key === 'phone'))
      throw conflict('Add an email or phone field first, or you will not be able to answer');
    audit(x, status === 'PUBLISHED' ? 'form.published' : 'form.disabled', id);
    return Object.assign(form, { status, updatedAt: now() });
  });

add('GET /conversions', { query: c.conversionListQuery }, ({ db, q }) =>
  page(
    newest(
      db.conversions.filter((v) => (!q.status || v.status === q.status) && (!q.leadId || v.leadId === q.leadId)),
      (v) => v.createdAt,
    ),
    q,
    (v) => conversionOut(db, v),
  ),
);
add('GET /conversions/:id', {}, ({ db, p: [id] }) => {
  const row = find(db.conversions, id, 'Conversion');
  const logs = newest(row.uploads, (l) => l.createdAt).map(({ id: logId, kind, outcome, error, createdAt }) => ({
    id: logId,
    kind,
    outcome,
    error,
    createdAt,
  }));
  return { ...conversionOut(db, row), logs };
});
add('POST /conversions/:id/retry', {}, ({ x, db, p: [id] }) => {
  const row = find(db.conversions, id, 'Conversion');
  if (row.status !== 'FAILED' && row.status !== 'REQUIRES_ATTENTION')
    throw conflict('This conversion is not waiting for a retry');
  audit(x, 'conversion.retried', id);
  upload(db, row);
});

const automationOut = (db: Db, a: Db['automations'][number]): c.Automation => {
  const runs = db.executions.filter((r) => r.automationId === a.id);
  return { ...a, runCount: runs.length, failureCount: runs.filter((r) => r.status === 'FAILED').length };
};
function saveAutomation(x: Act, id: string | null, input: z.output<typeof c.automationInput>) {
  const { db } = x;
  // Conditions that make no sense are refused now, not when a lead arrives.
  const probe = db.leads[0];
  if (probe) matches(c.LEAD_FIELDS, input.conditions, probe);
  const values = {
    ...input,
    description: input.description ?? null,
    schedule: input.trigger === 'schedule' ? (input.schedule ?? null) : null,
  };
  const automation = id
    ? Object.assign(find(db.automations, id, 'Automation'), values)
    : { ...values, id: newId(), lastRunAt: null };
  if (!id) db.automations.unshift(automation);
  audit(x, id ? 'automation.updated' : 'automation.created', automation.id, { name: automation.name });
  return automationOut(db, automation);
}
add('GET /automations', {}, ({ db }) => list(db.automations.map((a) => automationOut(db, a))));
add('POST /automations', { body: c.automationInput }, ({ x, body }) => saveAutomation(x, null, body));
add('GET /automations/:id', {}, ({ db, p: [id] }) => automationOut(db, find(db.automations, id, 'Automation')));
add('PUT /automations/:id', { body: c.automationInput }, ({ x, p: [id], body }) => saveAutomation(x, id, body));
add('PATCH /automations/:id', { body: z.object({ isEnabled: z.boolean() }) }, ({ x, db, p: [id], body }) => {
  const automation = Object.assign(find(db.automations, id, 'Automation'), body);
  audit(x, body.isEnabled ? 'automation.enabled' : 'automation.disabled', id, { name: automation.name });
});
add('DELETE /automations/:id', {}, ({ x, db, p: [id] }) => {
  audit(x, 'automation.deleted', id, { name: find(db.automations, id, 'Automation').name });
  db.automations = without(db.automations, id, 'Automation');
  db.executions = db.executions.filter((r) => r.automationId !== id);
});
add('GET /automations/:id/executions', { query: c.pageQuery }, ({ db, p: [id], q }) => {
  find(db.automations, id, 'Automation');
  return page(
    db.executions.filter((r) => r.automationId === id),
    q,
    ({ automationId: _, recordId, ...run }) => ({ ...run, record: personRef(db.leads, recordId) }),
  );
});
add('POST /automations/:id/executions/:runId/retry', {}, notHere);

add('POST /imports/preview', {}, ({ db, file }) => {
  if (!file?.file) throw invalid('Choose a file');
  return previewImport(db, file.file);
});
add('POST /imports', { body: c.importInput }, ({ x, body }) => {
  const job = runImport(x, body);
  audit(x, 'import.started', job.id, { mode: body.duplicateMode });
  return job;
});
add('GET /imports/:id', {}, ({ db, p: [id] }) => find(db.imports, id, 'Import'));

// ───────────── Integrations ─────────────

const connectorOf = (db: Db, key: string) => {
  const connector = db.connectors.find((k) => k.key === key);
  if (!connector) throw notFound('Integration');
  return connector;
};
const connected = (db: Db, key: string) => {
  const connector = connectorOf(db, key);
  if (connector.connection?.status !== 'DEMO') throw conflict('Connect it first');
  return { connector, connection: connector.connection };
};
add('GET /connectors', {}, ({ db }) => list(db.connectors));
add('GET /connectors/:key', {}, ({ db, p: [key] }) => connectorOf(db, key));
add('PUT /connectors/:key/config', {}, () => {
  // Never kept: someone could type the keys of a real account here.
  throw conflict('The showcase cannot connect real accounts, and it did not save what you typed.');
});
add('POST /connectors/:key/connect', {}, ({ x, db, p: [key] }) => {
  const { connection } = connectorOf(db, key);
  if (!connection) return notHere();
  Object.assign(connection, { status: 'DEMO', lastError: null });
  audit(x, 'connector.connected', connection.id, { connector: key });
  return { url: `/settings/integrations/${key}` };
});
add('POST /connectors/:key/disconnect', {}, ({ x, db, p: [key] }) => {
  const { connection } = connected(db, key);
  connection.status = 'DISCONNECTED';
  audit(x, 'connector.disconnected', connection.id, { connector: key });
});
add('POST /connectors/:key/check', {}, ({ db, p: [key] }) => {
  connected(db, key).connection.lastHealthCheckAt = now();
});
add('POST /connectors/:key/sync', {}, ({ db, p: [key] }) => {
  const { connector, connection } = connected(db, key);
  if (!connector.capabilities.includes('sync')) throw invalid('This integration has nothing to sync');
  connection.lastSyncAt = now();
});
add('GET /connectors/:key/forms', {}, ({ db, p: [key] }) => {
  connected(db, key);
  const forms = db.outsideForms[key];
  if (!forms) throw invalid('This integration cannot list its forms');
  return forms;
});
add('PUT /connectors/:key/mapping', { body: c.fieldMappingInput }, ({ x, db, p: [key], body }) => {
  const { connection } = connected(db, key);
  const forms = (db.outsideForms[key] ??= { data: [], mapping: {} });
  forms.mapping = body.mapping;
  audit(x, 'connector.fields_mapped', connection.id, { connector: key, count: Object.keys(body.mapping).length });
});
add('GET /connectors/:key/events', { query: c.pageQuery }, ({ db, p: [key], q }) =>
  page(
    db.webhookEvents.filter((e) => e.connectorKey === key),
    q,
    (e) => e,
  ),
);
add('POST /connectors/:key/test-event', {}, ({ x, db, p: [key] }) => {
  const { connector } = connected(db, key);
  if (!connector.capabilities.includes('webhooks')) throw invalid('This integration receives no events');
  const id = newId();
  // Only lead forms make a lead here. A test message or call is just listed.
  const lead = connector.capabilities.includes('leads')
    ? createLead(
        { ...x, userId: null, via: connector.name },
        c.createLeadInput.parse({
          fullName: `Test lead ${id.slice(0, 4)}`,
          email: `test.${id.slice(0, 8)}@example.com`,
          description: `A test event from ${connector.name}. Nobody really sent it.`,
          sourceId: db.sources.find((s) => key.startsWith(s.key.split('_')[0] ?? s.key))?.id,
        }),
        { flagDuplicates: true, activity: 'added this test lead' },
      )
    : null;
  db.webhookEvents.unshift({
    id,
    connectorKey: key,
    externalId: `test-${id.slice(0, 8)}`,
    isTest: true,
    status: 'PROCESSED',
    attempts: 1,
    error: null,
    resultLeadId: lead?.id ?? null,
    receivedAt: now(),
    processedAt: now(),
  });
});
add('POST /webhook-events/:id/replay', {}, notHere);

// ───────────── Answering ─────────────

const STATUS: Record<string, number> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DUPLICATE: 409,
  RATE_LIMITED: 429,
  UPSTREAM: 502,
};
/** What the API would send for this failure, or null when it is a bug. */
export function failure(error: unknown) {
  if (error instanceof DomainError)
    return { status: STATUS[error.code] ?? 400, code: error.code, message: error.message, details: error.details };
  if (!(error instanceof z.ZodError)) return null;
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  const [first] = Object.values(fields);
  const message = first ? `Check the form: ${first}` : 'Check the form';
  return { status: 400, code: 'VALIDATION', message, details: { fields } };
}

async function readForm(form: FormData): Promise<Upload> {
  const fields: Record<string, string> = {};
  let file: Upload['file'] = null;
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') fields[key] = value;
    else file = { name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) };
  }
  return { fields, file };
}

/** The visitor's request, answered with a copy so that no page can change the stored records by accident. */
export async function answer(method: string, path: string, query: Record<string, string>, body: unknown) {
  const input = body instanceof FormData ? await readForm(body) : (JSON.parse(JSON.stringify(body ?? null)) as unknown);
  const route = routes.find((r) => r.method === method && r.path.test(path));
  if (!route) throw new DomainError('NOT_FOUND', NOT_HERE);
  const [, first = '', second = ''] = route.path.exec(path) ?? [];
  const run = (db: Db) => {
    const result = route.run({ db, userId: db.meId, depth: 0 }, [first, second], query, input);
    return result === undefined ? undefined : (JSON.parse(JSON.stringify(result)) as unknown);
  };
  return method === 'GET' ? run(open()) : change(run);
}

/** The files behind the download links, which the pages open without going through `answer`. */
export function download(url: URL): { name: string; blob: Blob } {
  const [, kind = '', id = '', action = ''] = /^\/api\/v1\/(\w+)\/([\w-]+)(?:\/([\w-]+))?$/.exec(url.pathname) ?? [];
  const query = Object.fromEntries(url.searchParams);
  if (kind === 'attachments') {
    const file = find(open().attachments, id, 'File');
    const bytes = Uint8Array.from(atob(file.content), (ch) => ch.charCodeAt(0));
    // Always as unknown bytes, so that a page or drawing inside a file can never run on this site.
    return { name: file.fileName, blob: new Blob([bytes], { type: 'application/octet-stream' }) };
  }
  const day = new Date().toISOString().slice(0, 10);
  const table = (name: string, text: string) => ({
    name: `${name}-${day}.csv`,
    blob: new Blob([text], { type: 'text/csv;charset=utf-8' }),
  });
  if (kind === 'reports' && action === 'export')
    return table(id, reportCsv(report(open(), c.reportKey.parse(id), c.reportExportQuery.parse(query))));
  if ((kind === 'leads' || kind === 'deals') && id === 'export')
    return change((db) => {
      const q = c.exportQuery.parse(query);
      const x: Act = { db, userId: db.meId, depth: 0 };
      const text = kind === 'leads' ? leadsCsv(db, leadsFor(db, q)) : dealsCsv(db, dealsFor(db, q));
      audit(x, `${kind.slice(0, -1)}.exported`, null, { format: 'csv' });
      return table(kind, text);
    });
  throw new DomainError('NOT_FOUND', NOT_HERE);
}
