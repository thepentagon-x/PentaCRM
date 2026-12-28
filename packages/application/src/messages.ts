/** WhatsApp and similar conversations, grouped by lead. */
import type * as c from '@pentacrm/contracts';
import type { Message } from '@pentacrm/database';
import { invalid, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent } from './access';
import { addActivity, addAudit, addEvent, iso, ownScope, requireUser, type Ctx } from './context';

const messageOut = (m: Message): c.Message => ({
  id: m.id,
  channel: m.channel,
  direction: m.direction,
  status: m.status,
  body: m.body,
  templateName: m.templateName,
  error: m.error,
  sentAt: iso(m.sentAt),
});

export async function listConversations(ctx: Ctx): Promise<c.Conversation[]> {
  requireUser(ctx);
  // ponytail: the 100 most recent conversations, without pages. Add them when a team outgrows that.
  const rows = await ctx.db.message.findMany({
    where: { lead: { ...ownScope(ctx), archivedAt: null } },
    distinct: ['leadId'],
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 100,
    include: { lead: { select: { id: true, fullName: true, phone: true } } },
  });
  return rows.flatMap((m) =>
    m.lead
      ? [
          {
            lead: { id: m.lead.id, name: m.lead.fullName },
            phone: m.lead.phone,
            last: messageOut(m),
            unanswered: m.direction === 'INBOUND',
          },
        ]
      : [],
  );
}

export async function listMessages(ctx: Ctx, leadId: string): Promise<c.Message[]> {
  await assertParent(ctx.db, ctx, { leadId });
  const rows = await ctx.db.message.findMany({
    where: { leadId },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: 500,
  });
  return rows.reverse().map(messageOut);
}

export async function sendMessage(ctx: Ctx, input: z.output<typeof c.sendMessageInput>): Promise<c.Message> {
  requirePermission(ctx.actor, 'records.write');
  requireUser(ctx);
  await assertParent(ctx.db, ctx, { leadId: input.leadId });
  const connection = await ctx.db.connectorConnection.findFirst({
    where: { connectorKey: 'whatsapp-business', status: { in: ['CONNECTED', 'SYNCING', 'DEMO'] } },
  });
  if (!connection) throw invalid('WhatsApp is not connected. An admin can set it up in Integrations.');
  const lead = await ctx.db.lead.findUniqueOrThrow({ where: { id: input.leadId } });
  if (!lead.phoneNormalized) throw invalid('This lead has no valid phone number');
  return ctx.db.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        channel: 'whatsapp',
        direction: 'OUTBOUND',
        status: 'QUEUED',
        toNumber: lead.phoneNormalized,
        body: input.body,
        templateName: input.templateName,
        leadId: lead.id,
        contactId: lead.contactId,
      },
    });
    await addActivity(tx, ctx, { type: 'message.sent', summary: 'sent a WhatsApp message', leadId: lead.id });
    await addAudit(tx, ctx, 'message.queued', message.id);
    await addEvent(tx, ctx, 'message.queued', 'message', message.id);
    return messageOut(message);
  });
}
