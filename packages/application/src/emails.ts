/** The email inbox. Sending and syncing are done by the worker through the mailbox connector. */
import type * as c from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import { canSeeOwned, conflict, invalid, notFound, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent, contactScope } from './access';
import {
  addActivity,
  addAudit,
  addEvent,
  iso,
  isoOrNull,
  ownScope,
  pageArgs,
  ref,
  requireUser,
  type Ctx,
} from './context';
import { like } from './filters';
import { attachmentOut, threadScope, visibleMessages } from './records';

const include = {
  lead: { select: { id: true, fullName: true, ownerId: true } },
  deal: { select: { id: true, name: true, ownerId: true } },
  contact: { select: { id: true, fullName: true } },
} satisfies Prisma.EmailThreadInclude;
const messageInclude = {
  attachments: { include: { uploadedBy: { select: { id: true, name: true } } } },
} satisfies Prisma.EmailMessageInclude;

type MessageRow = Prisma.EmailMessageGetPayload<{ include: typeof messageInclude }>;
type ThreadRow = Prisma.EmailThreadGetPayload<{ include: typeof include }>;
const person = (r: { id: string; fullName: string } | null) => ref(r && { id: r.id, name: r.fullName });

/**
 * A thread can stay in someone's mailbox after its lead moved to a colleague, or reach them through a
 * lead while its contact stays private. Links they cannot open are left out, so no name leaks.
 */
async function onlyVisibleLinks<T extends ThreadRow>(ctx: Ctx, threads: T[]): Promise<T[]> {
  const ids = threads.flatMap((t) => t.contactId ?? []);
  const contacts = await ctx.db.contact.findMany({
    where: { AND: [{ id: { in: ids } }, contactScope(ctx)] },
    select: { id: true },
  });
  const open = new Set(contacts.map((r) => r.id));
  return threads.map((t) => ({
    ...t,
    lead: t.lead && canSeeOwned(ctx.actor, t.lead.ownerId) ? t.lead : null,
    deal: t.deal && canSeeOwned(ctx.actor, t.deal.ownerId) ? t.deal : null,
    contact: t.contact && open.has(t.contact.id) ? t.contact : null,
  }));
}

function threadOut(t: ThreadRow, messages: MessageRow[]): c.ThreadListItem {
  return {
    id: t.id,
    subject: t.subject,
    snippet: t.snippet,
    participants: [
      ...new Set(messages.flatMap((m) => (m.direction === 'INBOUND' ? [m.fromName ?? m.fromAddress] : m.to))),
    ].slice(0, 5),
    isRead: t.isRead,
    messageCount: messages.length,
    hasAttachments: messages.some((m) => m.attachments.length > 0),
    hasDraft: messages.some((m) => m.status === 'DRAFT'),
    lead: person(t.lead),
    deal: ref(t.deal),
    contact: person(t.contact),
    lastMessageAt: iso(t.lastMessageAt),
  };
}
const messageOut = (m: MessageRow): c.EmailMessage => ({
  id: m.id,
  direction: m.direction,
  status: m.status,
  fromAddress: m.fromAddress,
  fromName: m.fromName,
  to: m.to,
  cc: m.cc,
  bcc: m.direction === 'OUTBOUND' ? m.bcc : [],
  subject: m.subject,
  bodyText: m.bodyText,
  bodyHtml: m.bodyHtml,
  sentAt: isoOrNull(m.sentAt),
  error: m.error,
  attachments: m.attachments.map(attachmentOut),
});

export async function listThreads(ctx: Ctx, q: z.output<typeof c.threadListQuery>): Promise<c.Paged<c.ThreadListItem>> {
  const userId = requireUser(ctx);
  const parent = { leadId: q.leadId, dealId: q.dealId, contactId: q.contactId };
  const onRecord = Object.values(parent).some(Boolean);
  if (onRecord) await assertParent(ctx.db, ctx, parent);
  const folder: Prisma.EmailMessageWhereInput = {
    inbox: { direction: 'INBOUND' as const },
    sent: { direction: 'OUTBOUND' as const, status: { not: 'DRAFT' as const } },
    drafts: { status: 'DRAFT' as const, authorId: userId },
  }[q.folder];
  const where: Prisma.EmailThreadWhereInput = {
    AND: [
      threadScope(ctx),
      // A record shows every email about it. The inbox is the reader's own mailbox, and from the mailbox the
      // team shares only what belongs to a record they can open. Its other mail stays with its owner.
      onRecord ? parent : { OR: [{ ownerId: userId }, { connection: { isShared: true } }], messages: { some: folder } },
      // A new email that is still a draft is nobody else's business.
      { messages: { some: visibleMessages(ctx) } },
      q.unread ? { isRead: false } : {},
      q.search
        ? {
            OR: [
              { subject: like(q.search) },
              { snippet: like(q.search) },
              { messages: { some: { OR: [{ fromAddress: like(q.search) }, { fromName: like(q.search) }] } } },
              { leadId: { not: null }, lead: { ...ownScope(ctx), fullName: like(q.search) } },
            ],
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    ctx.db.emailThread.findMany({
      where,
      include: {
        ...include,
        messages: { where: visibleMessages(ctx), include: messageInclude, orderBy: { createdAt: 'asc' } },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(q),
    }),
    ctx.db.emailThread.count({ where }),
  ]);
  const visible = await onlyVisibleLinks(ctx, rows);
  return { data: visible.map((t) => threadOut(t, t.messages)), page: q.page, pageSize: q.pageSize, total };
}

export async function getThread(ctx: Ctx, id: string): Promise<c.Thread> {
  requireUser(ctx);
  const row = await ctx.db.emailThread.findFirst({
    where: { AND: [{ id }, threadScope(ctx), { messages: { some: visibleMessages(ctx) } }] },
    include: {
      ...include,
      messages: {
        where: visibleMessages(ctx),
        include: messageInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  const [t] = row ? await onlyVisibleLinks(ctx, [row]) : [];
  if (!t) throw notFound('Email');
  return { ...threadOut(t, t.messages), messages: t.messages.map(messageOut) };
}

/** Read and unread belong to the mailbox owner, or to the team when it shares the mailbox. */
export async function markThread(ctx: Ctx, id: string, isRead: boolean): Promise<void> {
  const thread = await ctx.db.emailThread.findFirst({
    where: { AND: [{ id }, threadScope(ctx)] },
    include: { connection: { select: { isShared: true } } },
  });
  if (!thread) throw notFound('Email');
  if (thread.ownerId === requireUser(ctx) || thread.connection?.isShared)
    await ctx.db.emailThread.update({ where: { id }, data: { isRead } });
}

/**
 * The mailbox a person sends from, or null when there is none: the one their conversation is in, else their
 * own, else the one shared with the team.
 */
export async function mailboxOf(tx: Tx, userId: string, conversationIn?: string | null) {
  const rows = await tx.connectorConnection.findMany({
    where: {
      connectorKey: 'gmail',
      status: { in: ['CONNECTED', 'SYNCING', 'DEMO'] },
      // Without a confirmed address nobody can tell whose mailbox it is.
      accountLabel: { not: null },
      OR: [{ userId }, { isShared: true, user: { status: 'ACTIVE' } }],
    },
  });
  return rows.find((r) => r.id === conversationIn) ?? rows.find((r) => r.userId === userId) ?? rows[0] ?? null;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Compose = z.output<typeof c.composeInput>;
/** Saves a draft, or queues an email to be sent. */
export const composeEmail = (ctx: Ctx, input: Compose) => ctx.db.$transaction((tx) => composeEmailIn(tx, ctx, input));

export async function composeEmailIn(tx: Tx, ctx: Ctx, input: Compose): Promise<{ threadId: string }> {
  requirePermission(ctx.actor, 'records.write');
  const userId = requireUser(ctx);
  await assertParent(tx, ctx, input, { optional: true });
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });

  const draft = input.draftId
    ? await tx.emailMessage.findFirst({
        where: { id: input.draftId, status: 'DRAFT', authorId: userId },
      })
    : null;
  if (input.draftId && !draft) throw notFound('Draft');
  const threadId = draft?.threadId ?? input.threadId;
  const thread = threadId
    ? await tx.emailThread.findFirst({ where: { AND: [{ id: threadId }, threadScope(ctx)] } })
    : null;
  if (threadId && !thread) throw notFound('Email');
  const mailbox = await mailboxOf(tx, userId, thread?.connectionId);
  if (input.send && !mailbox)
    throw invalid('Connect your mailbox in Integrations before sending. You can save this as a draft.');
  // Replying to a colleague's conversation starts a new one, unless it is in the mailbox the team shares.
  const own = thread && (thread.ownerId === userId || (mailbox && thread.connectionId === mailbox.id)) ? thread : null;
  const now = new Date();
  const links = {
    leadId: input.leadId ?? thread?.leadId,
    dealId: input.dealId ?? thread?.dealId,
    contactId: input.contactId ?? thread?.contactId,
  };
  const target =
    own ??
    (await tx.emailThread.create({
      data: { ...links, ownerId: userId, connectionId: mailbox?.id, subject: input.subject, isRead: true },
    }));
  const data = {
    direction: 'OUTBOUND' as const,
    status: input.send ? ('QUEUED' as const) : ('DRAFT' as const),
    fromAddress: mailbox?.accountLabel ?? user.email,
    fromName: user.name,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    bodyText: input.body,
    bodyHtml: `<p>${escapeHtml(input.body).replace(/\n/g, '<br>')}</p>`,
    authorId: userId,
    isAutomated: !!ctx.actor.via,
    error: null,
  };
  const message = draft
    ? await tx.emailMessage.update({ where: { id: draft.id }, data })
    : await tx.emailMessage.create({ data: { ...data, threadId: target.id } });

  // Only files this person uploaded, and only ones that are not part of something else.
  const usable = await tx.attachment.findMany({
    where: {
      id: { in: input.attachmentIds },
      uploadedById: userId,
      OR: [
        { emailMessageId: message.id },
        { emailMessageId: null, leadId: null, dealId: null, contactId: null, organizationId: null },
      ],
    },
  });
  if (usable.length !== new Set(input.attachmentIds).size) throw invalid('Attach the files again');
  await tx.attachment.updateMany({
    where: { emailMessageId: message.id, id: { notIn: input.attachmentIds } },
    data: { emailMessageId: null },
  });
  await tx.attachment.updateMany({
    where: { id: { in: input.attachmentIds } },
    data: { emailMessageId: message.id },
  });

  if (input.send) {
    await tx.emailThread.update({
      where: { id: target.id },
      data: {
        subject: target.subject || input.subject,
        snippet: input.body.replace(/\s+/g, ' ').slice(0, 160),
        lastMessageAt: now,
        connectionId: target.connectionId ?? mailbox?.id,
      },
    });
    await addEvent(tx, ctx, 'email.queued', 'email', message.id);
    await addAudit(tx, ctx, 'email.queued', message.id);
  } else if (!own) {
    await tx.emailThread.update({ where: { id: target.id }, data: { lastMessageAt: now } });
  }
  return { threadId: target.id };
}

export async function deleteDraft(ctx: Ctx, id: string): Promise<void> {
  const authorId = requireUser(ctx);
  await ctx.db.$transaction(async (tx) => {
    const message = await tx.emailMessage.findFirst({ where: { id, authorId } });
    if (!message) throw notFound('Draft');
    if (message.status !== 'DRAFT') throw conflict('Only drafts can be discarded');
    await tx.attachment.updateMany({ where: { emailMessageId: id }, data: { emailMessageId: null } });
    await tx.emailMessage.delete({ where: { id } });
    if ((await tx.emailMessage.count({ where: { threadId: message.threadId } })) === 0)
      await tx.emailThread.delete({ where: { id: message.threadId } });
    await addAudit(tx, ctx, 'email.draft_deleted', id);
  });
}

/**
 * Adds the timeline line for an email. Only the subject is shown, because the body stays in the thread.
 * It reaches the people who can open the thread and nobody else. Many can open a contact, so with only a
 * contact it is the mailbox owner's own line, and with a lead or deal it is left off the contact.
 */
export const emailActivity = (
  tx: Tx,
  ctx: Ctx,
  thread: { leadId: string | null; dealId: string | null; contactId: string | null; ownerId: string | null },
  type: 'email.received' | 'email.sent',
  subject: string,
  occurredAt: Date,
  messageId: string,
) => {
  const isPrivate = !thread.leadId && !thread.dealId;
  return addActivity(tx, isPrivate ? { ...ctx, actor: { ...ctx.actor, userId: thread.ownerId } } : ctx, {
    type,
    summary: type === 'email.sent' ? 'sent an email' : 'received an email',
    detail: subject,
    refId: messageId,
    leadId: thread.leadId,
    dealId: thread.dealId,
    contactId: isPrivate ? thread.contactId : null,
    isPrivate,
    occurredAt,
  });
};

/**
 * Removes every email of a mailbox, with its files, timeline lines and notifications. Leads and contacts stay,
 * also those an email created. Returns the files to delete once the transaction is saved.
 */
export async function removeMailIn(tx: Tx, connectionId: string): Promise<{ count: number; files: string[] }> {
  const files = await tx.attachment.findMany({
    where: { emailMessage: { thread: { connectionId } } },
    select: { storageKey: true },
  });
  // Two statements, because one with OR compares every line with every email.
  await tx.$executeRaw`
    DELETE FROM "Activity" a USING "EmailMessage" m, "EmailThread" t
    WHERE t."connectionId" = ${connectionId}::uuid AND m."threadId" = t.id
      AND a.type IN ('email.received', 'email.sent') AND a.data->>'refId' = m.id::text`;
  // Lines written before they named their email are found by its subject and its exact time.
  await tx.$executeRaw`
    DELETE FROM "Activity" a USING "EmailMessage" m, "EmailThread" t
    WHERE t."connectionId" = ${connectionId}::uuid AND m."threadId" = t.id
      AND a.data->>'refId' IS NULL AND a."occurredAt" = m."sentAt"
      AND a.type = CASE m.direction WHEN 'INBOUND' THEN 'email.received' ELSE 'email.sent' END
      AND coalesce(a.data->>'detail', '') = left(m.subject, 500)`;
  await tx.$executeRaw`
    DELETE FROM "Notification" n USING "EmailMessage" m, "EmailThread" t
    WHERE t."connectionId" = ${connectionId}::uuid AND m."threadId" = t.id
      AND split_part(n."dedupeKey", ':', 1) IN ('email', 'email-failed')
      AND split_part(n."dedupeKey", ':', 2) = m.id::text`;
  const count = await tx.emailMessage.count({ where: { thread: { connectionId } } });
  // Messages and attachments go with their conversation.
  await tx.emailThread.deleteMany({ where: { connectionId } });
  return { count, files: files.map((f) => f.storageKey) };
}
