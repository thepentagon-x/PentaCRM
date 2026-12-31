/** What hangs off a record: notes, comments, calls, files and the timeline. */
import type * as c from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import { can, forbidden, invalid, notFound, requirePermission } from '@pentacrm/domain';
import type { Readable } from 'node:stream';
import type { z } from 'zod';
import { assertParent, contactScope, type Parent } from './access';
import {
  addActivity,
  addAudit,
  changedFields,
  iso,
  notify,
  ownScope,
  pageArgs,
  requireUser,
  toDate,
  type Ctx,
} from './context';
import { visibleNotes } from './mappers';

const person = { select: { id: true, name: true } } as const;
const parentOf = ({ leadId, dealId, contactId, organizationId }: Parent) => ({
  leadId,
  dealId,
  contactId,
  organizationId,
});

/** A deal also shows what happened on the lead it came from, if the actor may see that lead. */
async function timelineWhere(ctx: Ctx, parent: Parent) {
  await assertParent(ctx.db, ctx, parent);
  if (!parent.dealId) return parentOf(parent);
  const deal = await ctx.db.deal.findUnique({
    where: { id: parent.dealId },
    select: { lead: { select: { id: true, ownerId: true } } },
  });
  const lead = deal?.lead;
  const visible = lead && (can(ctx.actor, 'records.read_all') || lead.ownerId === ctx.actor.userId);
  return visible ? { OR: [{ dealId: parent.dealId }, { leadId: lead.id }] } : { dealId: parent.dealId };
}

/** The timeline quotes notes and comments. The quote must follow an edit, a deletion or a change to private. */
async function requote(tx: Tx, type: string, refId: string, text: string | null, isPrivate = false): Promise<void> {
  await tx.activity.updateMany({
    where: { type, data: { path: ['refId'], equals: refId } },
    data: { isPrivate, data: { refId, ...(text ? { detail: text.slice(0, 500) } : {}) } },
  });
}

// ───────────── Timeline ─────────────

export async function listActivities(
  ctx: Ctx,
  q: Parent & { page: number; pageSize: number; type?: string },
): Promise<c.Paged<c.Activity>> {
  const onRecord = q.leadId || q.dealId || q.contactId || q.organizationId;
  const where: Prisma.ActivityWhereInput = {
    AND: [
      onRecord
        ? await timelineWhere(ctx, q)
        : can(ctx.actor, 'records.read_all')
          ? {}
          : {
              OR: [
                { lead: ownScope(ctx) },
                { deal: ownScope(ctx) },
                { contactId: { not: null }, contact: contactScope(ctx) },
                { organizationId: { not: null } },
              ],
            },
      { OR: [{ isPrivate: false }, ...(ctx.actor.userId ? [{ actorId: ctx.actor.userId }] : [])] },
      q.type ? { type: { startsWith: q.type } } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    ctx.db.activity.findMany({
      where,
      include: {
        actor: person,
        lead: { select: { id: true, fullName: true } },
        deal: person,
        contact: { select: { id: true, fullName: true } },
        organization: person,
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.activity.count({ where }),
  ]);
  const recordOf = (a: (typeof rows)[number]): c.Activity['record'] =>
    a.lead
      ? { type: 'lead', id: a.lead.id, name: a.lead.fullName }
      : a.deal
        ? { type: 'deal', ...a.deal }
        : a.contact
          ? { type: 'contact', id: a.contact.id, name: a.contact.fullName }
          : a.organization
            ? { type: 'organization', ...a.organization }
            : null;
  return {
    data: rows.map((a) => ({
      id: a.id,
      type: a.type,
      summary: a.summary,
      data: a.data as Record<string, unknown>,
      actor: a.actor,
      record: recordOf(a),
      occurredAt: iso(a.occurredAt),
    })),
    page: q.page,
    pageSize: q.pageSize,
    total,
  };
}

// ───────────── Notes ─────────────

type NoteRow = Prisma.NoteGetPayload<{ include: { author: typeof person } }>;
const noteOut = (ctx: Ctx, n: NoteRow): c.Note => ({
  id: n.id,
  title: n.title,
  body: n.body,
  isPrivate: n.isPrivate,
  author: n.author,
  canEdit: n.authorId !== null && n.authorId === ctx.actor.userId && can(ctx.actor, 'records.write'),
  createdAt: iso(n.createdAt),
  updatedAt: iso(n.updatedAt),
});

export async function listNotes(ctx: Ctx, parent: Parent): Promise<c.Note[]> {
  const where = await timelineWhere(ctx, parent);
  const rows = await ctx.db.note.findMany({
    where: { AND: [where, visibleNotes(ctx)] },
    include: { author: person },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map((n) => noteOut(ctx, n));
}

export async function createNote(ctx: Ctx, input: z.output<typeof c.noteInput>): Promise<c.Note> {
  requirePermission(ctx.actor, 'records.write');
  const authorId = requireUser(ctx);
  return ctx.db.$transaction(async (tx) => {
    await assertParent(tx, ctx, input);
    const note = await tx.note.create({ data: { ...input, authorId }, include: { author: person } });
    await addActivity(tx, ctx, {
      type: 'note.created',
      summary: input.isPrivate ? 'added a private note' : 'added a note',
      // The text stays out of the timeline when private, so changing who sees it later cannot leak it.
      detail: input.isPrivate ? null : input.body,
      refId: note.id,
      isPrivate: input.isPrivate,
      ...parentOf(input),
    });
    await addAudit(tx, ctx, 'note.created', note.id);
    return noteOut(ctx, note);
  });
}

/** Only the author may change a note, including one shared with the team. */
async function ownNote(ctx: Ctx, id: string) {
  requirePermission(ctx.actor, 'records.write');
  const note = await ctx.db.note.findFirst({ where: { AND: [{ id }, visibleNotes(ctx)] } });
  if (!note) throw notFound('Note');
  await assertParent(ctx.db, ctx, note);
  if (note.authorId !== ctx.actor.userId) throw forbidden('Only the author can change this note');
  return note;
}
export async function updateNote(ctx: Ctx, id: string, input: z.output<typeof c.notePatch>): Promise<c.Note> {
  const before = await ownNote(ctx, id);
  const note = await ctx.db.$transaction(async (tx) => {
    const isPrivate = input.isPrivate ?? before.isPrivate;
    await requote(tx, 'note.created', id, isPrivate ? null : (input.body ?? before.body), isPrivate);
    await addAudit(tx, ctx, 'note.updated', id, { fields: changedFields(input) });
    return tx.note.update({ where: { id }, data: input, include: { author: person } });
  });
  return noteOut(ctx, note);
}
export async function deleteNote(ctx: Ctx, id: string): Promise<void> {
  const note = await ownNote(ctx, id);
  await ctx.db.$transaction(async (tx) => {
    await requote(tx, 'note.created', id, null, note.isPrivate);
    await tx.note.delete({ where: { id } });
    await addAudit(tx, ctx, 'note.deleted', id);
  });
}

// ───────────── Comments ─────────────

const commentInclude = { author: person, mentions: { include: { user: person } } } satisfies Prisma.CommentInclude;
const commentOut = (ctx: Ctx, x: Prisma.CommentGetPayload<{ include: typeof commentInclude }>): c.Comment => ({
  id: x.id,
  body: x.body,
  author: x.author,
  mentions: x.mentions.map((m) => m.user),
  canEdit: x.authorId !== null && x.authorId === ctx.actor.userId,
  createdAt: iso(x.createdAt),
});

export async function listComments(ctx: Ctx, parent: Parent): Promise<c.Comment[]> {
  const rows = await ctx.db.comment.findMany({
    where: await timelineWhere(ctx, { leadId: parent.leadId, dealId: parent.dealId }),
    include: commentInclude,
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  return rows.map((x) => commentOut(ctx, x));
}

export async function createComment(ctx: Ctx, input: z.output<typeof c.commentInput>): Promise<c.Comment> {
  requirePermission(ctx.actor, 'records.write');
  const authorId = requireUser(ctx);
  return ctx.db.$transaction(async (tx) => {
    const parent = { leadId: input.leadId, dealId: input.dealId };
    await assertParent(tx, ctx, parent);
    const mentioned = await tx.user.findMany({
      where: { id: { in: input.mentionIds }, status: 'ACTIVE' },
      select: { id: true },
    });
    const comment = await tx.comment.create({
      data: { ...parent, body: input.body, authorId, mentions: { create: mentioned.map((u) => ({ userId: u.id })) } },
      include: commentInclude,
    });
    await addActivity(tx, ctx, {
      type: 'comment.created',
      summary: 'commented',
      detail: input.body,
      refId: comment.id,
      ...parent,
    });
    await addAudit(tx, ctx, 'comment.created', comment.id);
    // The notification does not quote the comment: the person may not have access to the record.
    await notify(
      tx,
      ctx,
      mentioned.map((u) => u.id),
      {
        type: 'comment.mention',
        title: `${ctx.actor.name} mentioned you in a comment`,
        link: input.leadId ? `/leads/${input.leadId}` : `/deals/${input.dealId}`,
      },
    );
    return commentOut(ctx, comment);
  });
}

export async function deleteComment(ctx: Ctx, id: string): Promise<void> {
  const comment = await ctx.db.comment.findUnique({ where: { id } });
  if (!comment) throw notFound('Comment');
  await assertParent(ctx.db, ctx, comment);
  if (comment.authorId !== requireUser(ctx)) throw forbidden('Only the author can delete this comment');
  await ctx.db.$transaction(async (tx) => {
    await requote(tx, 'comment.created', id, null);
    await tx.comment.delete({ where: { id } });
    await addAudit(tx, ctx, 'comment.deleted', id);
  });
}

// ───────────── Calls ─────────────

export async function listCalls(ctx: Ctx, parent: Parent): Promise<c.Call[]> {
  const rows = await ctx.db.callLog.findMany({
    where: await timelineWhere(ctx, { leadId: parent.leadId, dealId: parent.dealId, contactId: parent.contactId }),
    include: { user: person },
    orderBy: { startedAt: 'desc' },
    take: 200,
  });
  return rows.map((x) => ({
    id: x.id,
    direction: x.direction,
    status: x.status,
    fromNumber: x.fromNumber,
    toNumber: x.toNumber,
    durationSec: x.durationSec,
    startedAt: iso(x.startedAt),
    summary: x.summary,
    recordingUrl: x.recordingId && `/api/v1/calls/${x.id}/recording`,
    provider: x.provider,
    user: x.user,
  }));
}

export async function logCall(ctx: Ctx, input: z.output<typeof c.callInput>): Promise<{ id: string }> {
  requirePermission(ctx.actor, 'records.write');
  const userId = requireUser(ctx);
  if (input.startedAt && Date.parse(input.startedAt) > Date.now() + 60_000)
    throw invalid('A call cannot be logged before it happens', {
      fields: { startedAt: 'Choose a time that has passed' },
    });
  return ctx.db.$transaction(async (tx) => {
    const parent = { leadId: input.leadId, dealId: input.dealId };
    await assertParent(tx, ctx, parent);
    const inbound = input.direction === 'INBOUND';
    const call = await tx.callLog.create({
      data: {
        ...parent,
        direction: input.direction,
        status: input.status,
        durationSec: input.durationSec,
        summary: input.summary,
        startedAt: toDate(input.startedAt) ?? undefined,
        fromNumber: inbound ? input.phoneNumber : null,
        toNumber: inbound ? null : input.phoneNumber,
        userId,
      },
    });
    await addActivity(tx, ctx, { type: 'call.logged', summary: 'logged a call', detail: input.summary, ...parent });
    await addAudit(tx, ctx, 'call.logged', call.id);
    return { id: call.id };
  });
}

// ───────────── Files ─────────────

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const attachmentOut = (
  a: Prisma.AttachmentGetPayload<{ include: { uploadedBy: typeof person } }>,
): c.Attachment => ({
  id: a.id,
  fileName: a.fileName,
  contentType: a.contentType,
  sizeBytes: a.sizeBytes,
  uploadedBy: a.uploadedBy,
  createdAt: iso(a.createdAt),
});

export async function listAttachments(ctx: Ctx, parent: Parent): Promise<c.Attachment[]> {
  const rows = await ctx.db.attachment.findMany({
    where: await timelineWhere(ctx, parent),
    include: { uploadedBy: person },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map(attachmentOut);
}

/** Keeps the readable part of a name. Path parts, control characters and direction marks are dropped. */
export const cleanFileName = (name: string): string =>
  (name.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069"]/g, '')
    .trim()
    .slice(-200) || 'file';

/** Without a parent the file is private to its uploader until an email that uses it is saved. */
export async function addAttachment(
  ctx: Ctx,
  parent: Parent,
  file: { name: string; contentType: string; data: Buffer },
): Promise<c.Attachment> {
  requirePermission(ctx.actor, 'records.write');
  const uploadedById = requireUser(ctx);
  if (file.data.length === 0) throw invalid('This file is empty');
  if (file.data.length > MAX_FILE_BYTES) throw invalid('Files can be up to 20 MB');
  await assertParent(ctx.db, ctx, parent, { optional: true });
  const storageKey = await ctx.files.put(file.data);
  try {
    return await ctx.db.$transaction(async (tx) => {
      const fileName = cleanFileName(file.name);
      const row = await tx.attachment.create({
        data: {
          ...parentOf(parent),
          fileName,
          contentType: file.contentType.slice(0, 120),
          sizeBytes: file.data.length,
          storageKey,
          uploadedById,
        },
        include: { uploadedBy: person },
      });
      if (Object.values(parentOf(parent)).some(Boolean))
        await addActivity(tx, ctx, {
          type: 'attachment.added',
          summary: 'attached a file',
          detail: fileName,
          ...parentOf(parent),
        });
      await addAudit(tx, ctx, 'attachment.added', row.id);
      return attachmentOut(row);
    });
  } catch (error) {
    await ctx.files.remove([storageKey]);
    throw error;
  }
}

/** Who may open a conversation: its mailbox owner, or anyone who can open a linked lead or deal. */
export const threadScope = (ctx: Ctx): Prisma.EmailThreadWhereInput => ({
  OR: [
    ...(ctx.actor.userId ? [{ ownerId: ctx.actor.userId }] : []),
    { leadId: { not: null }, lead: ownScope(ctx) },
    { dealId: { not: null }, deal: ownScope(ctx) },
  ],
});

/** Drafts belong to the mailbox owner, even on a thread that others can read through a shared lead. */
export const visibleMessages = (ctx: Ctx): Prisma.EmailMessageWhereInput => ({
  OR: [{ status: { not: 'DRAFT' } }, { thread: { ownerId: ctx.actor.userId } }],
});

async function visibleAttachment(ctx: Ctx, id: string) {
  const row = await ctx.db.attachment.findUnique({ where: { id } });
  if (!row) throw notFound('File');
  const parent = parentOf(row);
  if (Object.values(parent).some(Boolean)) await assertParent(ctx.db, ctx, parent);
  else if (row.emailMessageId) {
    const seen = await ctx.db.emailMessage.count({
      where: { AND: [{ id: row.emailMessageId, thread: threadScope(ctx) }, visibleMessages(ctx)] },
    });
    if (!seen) throw notFound('File');
  } else if (row.uploadedById !== ctx.actor.userId) throw notFound('File');
  return row;
}

export async function openAttachment(
  ctx: Ctx,
  id: string,
): Promise<{ fileName: string; contentType: string; sizeBytes: number; stream: Readable }> {
  const row = await visibleAttachment(ctx, id);
  if (!(await ctx.files.exists(row.storageKey))) throw notFound('File');
  return {
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    stream: ctx.files.stream(row.storageKey),
  };
}

export async function deleteAttachment(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.write');
  const row = await visibleAttachment(ctx, id);
  if (row.uploadedById !== ctx.actor.userId && !can(ctx.actor, 'records.delete'))
    throw forbidden('Only the person who attached this file can delete it');
  await ctx.db.$transaction(async (tx) => {
    await tx.attachment.delete({ where: { id } });
    await addAudit(tx, ctx, 'attachment.deleted', id);
  });
  await ctx.files.remove([row.storageKey]);
}
