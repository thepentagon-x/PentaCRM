/** Syncing connections, and reading and sending mail through a connected mailbox. Runs in the worker. */
import { ProviderError, type IncomingEmail } from '@pentacrm/connector-sdk';
import type { ConnectorConnection, Tx } from '@pentacrm/database';
import { SYSTEM_ACTOR, normalizeEmail } from '@pentacrm/domain';
import { buffer } from 'node:stream/consumers';
import { actorForUser } from './auth';
import { connectionFailed, openConnection, type OpenConnection } from './connections';
import { contactScope } from './access';
import { addAudit, addEvent, notify, ownScope, settingsOf, type Ctx, type Deps } from './context';
import { emailActivity, mailboxOf } from './emails';
import { createLeadIn } from './leads';
import { storeEvents } from './webhooks';
import { MAX_FILE_BYTES, cleanFileName } from './records';

const system = (deps: Deps): Ctx => ({ ...deps, actor: SYSTEM_ACTOR });
const isUniqueError = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

/** Reads new mail or events, page by page. The position is saved after each page, so a restart continues there. */
export async function syncConnection(deps: Deps, id: string): Promise<{ saved: number }> {
  let saved = 0;
  try {
    const opened = await openConnection(deps, id);
    const { operations, session, row } = opened;
    const { email, events } = operations;
    const readEvents =
      events &&
      (async (cursor: string | null) => {
        const page = await events.fetch(session, cursor);
        saved += await storeEvents(system(deps), row, page.events);
        return page;
      });
    const readMail =
      email &&
      (async (cursor: string | null) => {
        const page = await email.readPage(session, cursor);
        for (const message of page.messages) if (await saveEmail(deps, opened, message, page.isBackfill)) saved++;
        return page;
      });
    const readNext = readEvents ?? readMail;
    if (!readNext) return { saved };
    const isDemo = row.status === 'DEMO';
    // Demo stays labelled Demo throughout.
    await deps.db.connectorConnection.updateMany({ where: { id, status: 'CONNECTED' }, data: { status: 'SYNCING' } });
    let cursor = row.syncCursor;
    for (let more = true; more;) {
      const page = await readNext(cursor);
      cursor = page.cursor;
      more = page.hasMore;
      const { count } = await deps.db.connectorConnection.updateMany({
        where: { id, status: { in: isDemo ? ['DEMO'] : ['CONNECTED', 'SYNCING', 'ERROR'] } },
        data: { syncCursor: cursor },
      });
      // Disconnected while reading: stop. Disconnecting has removed what was saved.
      if (count === 0) return { saved };
    }
    await deps.db.connectorConnection.updateMany({
      where: { id, status: { in: ['SYNCING', 'ERROR'] } },
      data: { status: 'CONNECTED' },
    });
    await deps.db.connectorConnection.updateMany({ where: { id }, data: { lastSyncAt: new Date(), lastError: null } });
    return { saved };
  } catch (error) {
    // A short problem is tried again by the queue, without alarming anyone.
    if (error instanceof ProviderError && error.canRetry)
      await deps.db.connectorConnection.updateMany({ where: { id, status: 'SYNCING' }, data: { status: 'CONNECTED' } });
    else await connectionFailed(deps, id, error);
    throw error;
  }
}

/**
 * Who an address belongs to, among the records the mailbox owner may open. The owner's own leads come first.
 * Linking shows the conversation to everyone who can open the lead, so a mailbox is never linked to a
 * record its owner cannot see. A conversation that was private until now is linked only to the owner's own lead.
 */
async function match(tx: Tx, ctx: Ctx, addresses: string[], ownerId: string | null, wasPrivate: boolean) {
  const emails = addresses.flatMap((a) => normalizeEmail(a) ?? []);
  if (emails.length === 0) return { leadId: null, contactId: null };
  const mine = wasPrivate && ownerId ? { ownerId } : {};
  const [leads, contact] = [
    await tx.lead.findMany({
      where: { AND: [{ emailNormalized: { in: emails }, archivedAt: null }, ownScope(ctx), mine] },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, ownerId: true, contactId: true },
    }),
    await tx.contact.findFirst({
      where: { AND: [{ emailNormalized: { in: emails }, archivedAt: null }, contactScope(ctx)] },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    }),
  ];
  const lead = leads.find((l) => l.ownerId === ownerId) ?? leads[0];
  return { leadId: lead?.id ?? null, contactId: lead?.contactId ?? contact?.id ?? null };
}

/** Saves one message. False when it was already there. */
async function saveEmail(
  deps: Deps,
  { row, operations, session }: OpenConnection,
  email: IncomingEmail,
  isBackfill: boolean,
): Promise<boolean> {
  const known = await deps.db.emailMessage.count({
    where: { providerMessageId: email.id, thread: { connectionId: row.id } },
  });
  if (known > 0) return false;

  // Files are fetched first, so no transaction waits for the network.
  const files: { fileName: string; contentType: string; sizeBytes: number; storageKey: string }[] = [];
  for (const a of email.attachments) {
    if (a.sizeBytes > MAX_FILE_BYTES) continue;
    const data = await operations.email?.readAttachment(session, email.id, a.id);
    if (!data || data.length > MAX_FILE_BYTES) continue;
    files.push({
      fileName: cleanFileName(a.fileName),
      contentType: a.contentType.slice(0, 100),
      sizeBytes: data.length,
      storageKey: await deps.files.put(data),
    });
  }
  try {
    const isNew = await deps.db.$transaction((tx) => saveEmailIn(tx, deps, row, email, files, isBackfill));
    if (!isNew) await deps.files.remove(files.map((f) => f.storageKey));
    return isNew;
  } catch (error) {
    await deps.files.remove(files.map((f) => f.storageKey));
    // Two syncs of one mailbox can meet. The other one saved it.
    if (isUniqueError(error)) return false;
    throw error;
  }
}

async function saveEmailIn(
  tx: Tx,
  deps: Deps,
  row: ConnectorConnection,
  email: IncomingEmail,
  files: { fileName: string; contentType: string; sizeBytes: number; storageKey: string }[],
  isBackfill: boolean,
): Promise<boolean> {
  const ctx = system(deps);
  // Disconnecting waits for this lock and then removes the mail, so nothing can be saved after it.
  const [mailbox] = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text FROM "ConnectorConnection" WHERE id = ${row.id}::uuid FOR SHARE`;
  if (!mailbox || mailbox.status === 'DISCONNECTED') return false;
  if (email.rfcMessageId) {
    // Sent from the CRM a moment ago, and now seen in the mailbox.
    const ours = await tx.emailMessage.findFirst({
      where: { rfcMessageId: email.rfcMessageId, direction: 'OUTBOUND', thread: { connectionId: row.id } },
    });
    if (ours) {
      if (!ours.providerMessageId)
        await tx.emailMessage.update({ where: { id: ours.id }, data: { providerMessageId: email.id } });
      return false;
    }
  }
  const inbound = !email.isSent;
  const others = inbound ? [email.from.address] : [...email.to, ...email.cc];
  const unique = { connectionId_providerThreadId: { connectionId: row.id, providerThreadId: email.threadId } };
  const existing = await tx.emailThread.findUnique({ where: unique });
  let links = { leadId: existing?.leadId ?? null, contactId: existing?.contactId ?? null };
  if (!links.leadId) {
    const actor = row.userId ? await actorForUser(deps, row.userId) : SYSTEM_ACTOR;
    if (!actor) throw new ProviderError('auth', 'This account is turned off');
    const found = await match(tx, { ...deps, actor }, others, row.userId, !!existing);
    links = { leadId: found.leadId, contactId: links.contactId ?? found.contactId };
  }
  const text = email.text.replaceAll('\0', '');
  const sender = normalizeEmail(email.from.address);
  if (
    !links.leadId &&
    !existing &&
    inbound &&
    !isBackfill &&
    !email.isAutomated &&
    sender &&
    (await settingsOf(tx)).createLeadFromEmail &&
    // A colleague may already be talking to this person. That is not a new lead.
    (await tx.lead.count({ where: { emailNormalized: sender, archivedAt: null } })) === 0
  ) {
    const source = await tx.leadSource.findFirst({ where: { key: 'email' } });
    // Mail to the whole team is for whoever takes it, not for the person who connected the mailbox.
    const owner =
      row.userId && !row.isShared ? await tx.user.findFirst({ where: { id: row.userId, status: 'ACTIVE' } }) : null;
    const { id } = await createLeadIn(
      tx,
      ctx,
      {
        fullName: (email.from.name ?? email.from.address).slice(0, 160),
        email: email.from.address,
        sourceId: source?.id,
        ownerId: owner?.id ?? null,
        contactId: links.contactId,
        description: email.subject.slice(0, 500) || undefined,
        customFields: {},
        allowDuplicate: false,
      },
      { onDuplicate: 'flag', activity: 'added this lead from an email', isDemo: row.status === 'DEMO' },
    );
    links.leadId = id;
  }
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 160);
  const subject = email.subject.slice(0, 500);
  const latest = !existing || email.sentAt >= existing.lastMessageAt;
  const thread = existing
    ? await tx.emailThread.update({
        where: { id: existing.id },
        data: {
          ...links,
          ...(latest ? { snippet, lastMessageAt: email.sentAt } : {}),
          ...(inbound && email.isUnread ? { isRead: false } : {}),
        },
      })
    : await tx.emailThread.create({
        data: {
          ...links,
          connectionId: row.id,
          providerThreadId: email.threadId,
          ownerId: row.userId,
          subject,
          snippet,
          isRead: !(inbound && email.isUnread),
          lastMessageAt: email.sentAt,
          isDemo: row.status === 'DEMO',
        },
      });
  const message = await tx.emailMessage.create({
    data: {
      threadId: thread.id,
      providerMessageId: email.id,
      rfcMessageId: email.rfcMessageId?.slice(0, 1000),
      direction: inbound ? 'INBOUND' : 'OUTBOUND',
      status: inbound ? 'RECEIVED' : 'SENT',
      fromAddress: email.from.address,
      fromName: email.from.name,
      to: email.to,
      cc: email.cc,
      bcc: email.bcc,
      subject,
      bodyText: text,
      bodyHtml: email.html?.replaceAll('\0', ''),
      sentAt: email.sentAt,
      createdAt: email.sentAt,
      attachments: { create: files },
    },
  });
  if (links.leadId || links.contactId)
    await emailActivity(tx, ctx, thread, inbound ? 'email.received' : 'email.sent', subject, email.sentAt, message.id);
  if (inbound && !isBackfill) {
    if (links.leadId) {
      const lead = await tx.lead.findUnique({ where: { id: links.leadId } });
      await notify(tx, ctx, [lead?.ownerId], {
        type: 'email.received',
        title: `${lead?.fullName ?? 'A lead'} sent an email`,
        body: subject,
        link: `/leads/${links.leadId}`,
        dedupeKey: `email:${message.id}`,
      });
    }
    // An automatic reply must not set off an automation that writes back.
    if (!email.isAutomated) await addEvent(tx, ctx, 'email.received', 'email', message.id, { leadId: links.leadId });
  }
  return true;
}

/**
 * Sends a queued email. `attempt` counts from 1; from the second on, the mailbox is searched first,
 * because the earlier attempt may have arrived without us hearing about it.
 */
export async function sendQueuedEmail(deps: Deps, messageId: string, attempt: number, isLast: boolean): Promise<void> {
  const email = await deps.db.emailMessage.findUnique({
    where: { id: messageId },
    include: { attachments: true, thread: true },
  });
  if (!email || email.status !== 'QUEUED') return;
  const { thread } = email;
  const authorId = email.authorId ?? thread.ownerId;
  const actor = authorId ? await actorForUser(deps, authorId) : null;
  const fail = async (reason: string) => {
    await deps.db.$transaction(async (tx) => {
      const { count } = await tx.emailMessage.updateMany({
        where: { id: messageId, status: 'QUEUED' },
        data: { status: 'FAILED', error: reason },
      });
      if (count === 0) return;
      await addAudit(tx, system(deps), 'error.email_not_sent', messageId, { message: reason });
      await notify(tx, system(deps), [authorId], {
        type: 'email.failed',
        title: 'An email could not be sent',
        body: reason,
        link: `/email/${thread.id}`,
        dedupeKey: `email-failed:${messageId}`,
      });
    });
  };
  const mailbox = authorId ? await mailboxOf(deps.db, authorId, thread.connectionId) : null;
  if (!actor || !mailbox) return fail('The mailbox is no longer connected');
  // Never from another address than the one it was written for, such as when sharing stopped meanwhile.
  if (mailbox.accountLabel !== email.fromAddress)
    return fail(`${email.fromAddress} can no longer be used. Write the email again to send it from your own mailbox.`);

  const earlier = await deps.db.emailMessage.findMany({
    where: { threadId: thread.id, rfcMessageId: { not: null }, id: { not: messageId }, status: { not: 'DRAFT' } },
    orderBy: { createdAt: 'asc' },
    select: { rfcMessageId: true },
  });
  const rfcMessageId = `<${messageId}@${email.fromAddress.split('@')[1] ?? 'pentacrm.local'}>`;
  try {
    const { operations, session } = await openConnection(deps, mailbox.id);
    if (!operations.email) return await fail('This mailbox cannot send');
    // Saved before sending, so a sync that sees the message first recognises it.
    await deps.db.emailMessage.update({ where: { id: messageId }, data: { rfcMessageId } });
    const sent = await operations.email.send(session, {
      rfcMessageId,
      from: { address: session.account ?? email.fromAddress, name: email.fromName ?? undefined },
      to: email.to,
      cc: email.cc,
      bcc: email.bcc,
      subject: email.subject,
      text: email.bodyText,
      html: email.bodyHtml,
      isAutomated: email.isAutomated,
      threadId: thread.connectionId === mailbox.id ? thread.providerThreadId : null,
      references: earlier.flatMap((m) => m.rfcMessageId ?? []).slice(-20),
      attachments: await Promise.all(
        email.attachments.map(async (a) => ({
          fileName: a.fileName,
          contentType: a.contentType,
          content: await buffer(deps.files.stream(a.storageKey)),
        })),
      ),
      mayExist: attempt > 1,
    });
    await deps.db.$transaction(async (tx) => {
      const now = new Date();
      await tx.emailMessage.update({
        where: { id: messageId },
        data: { status: 'SENT', providerMessageId: sent.id, sentAt: now, error: null },
      });
      const taken = await tx.emailThread.count({
        where: { connectionId: mailbox.id, providerThreadId: sent.threadId, id: { not: thread.id } },
      });
      await tx.emailThread.update({
        where: { id: thread.id },
        data: {
          lastMessageAt: now,
          ...(thread.providerThreadId || taken ? {} : { providerThreadId: sent.threadId, connectionId: mailbox.id }),
        },
      });
      await emailActivity(tx, { ...deps, actor }, thread, 'email.sent', email.subject, now, messageId);
    });
  } catch (error) {
    if (!(error instanceof ProviderError)) {
      if (isLast) await fail('Something went wrong on our side');
      throw error;
    }
    if (error.kind === 'auth') await connectionFailed(deps, mailbox.id, error);
    if (!error.canRetry || isLast) await fail(error.message);
    if (error.canRetry) throw error;
  }
}
