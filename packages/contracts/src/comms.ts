import { z } from 'zod';
import { flag, id, isoDate, pageQuery, ref } from './common';
import { attachment, direction } from './crm';

export const mailFolder = z.enum(['inbox', 'sent', 'drafts']);
export type MailFolder = z.infer<typeof mailFolder>;
export const threadListQuery = pageQuery.extend({
  folder: mailFolder.default('inbox'),
  search: z.string().trim().max(200).optional(),
  unread: flag.optional(),
  leadId: id.optional(),
  dealId: id.optional(),
  contactId: id.optional(),
});
export const emailStatus = z.enum(['DRAFT', 'QUEUED', 'SENT', 'RECEIVED', 'FAILED']);
export const threadListItem = z.object({
  id,
  subject: z.string(),
  snippet: z.string().nullable(),
  participants: z.array(z.string()),
  isRead: z.boolean(),
  messageCount: z.number(),
  hasAttachments: z.boolean(),
  hasDraft: z.boolean(),
  lead: ref.nullable(),
  deal: ref.nullable(),
  contact: ref.nullable(),
  lastMessageAt: isoDate,
});
export type ThreadListItem = z.infer<typeof threadListItem>;
export const emailMessage = z.object({
  id,
  direction,
  status: emailStatus,
  fromAddress: z.string(),
  fromName: z.string().nullable(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  subject: z.string(),
  bodyText: z.string(),
  bodyHtml: z.string().nullable(),
  sentAt: isoDate.nullable(),
  error: z.string().nullable(),
  attachments: z.array(attachment),
});
export type EmailMessage = z.infer<typeof emailMessage>;
export const thread = threadListItem.extend({ messages: z.array(emailMessage) });
export type Thread = z.infer<typeof thread>;
const addresses = z.array(z.email()).max(50);
export const composeInput = z
  .object({
    threadId: id.optional(),
    /** Set when editing an existing draft. */
    draftId: id.optional(),
    leadId: id.optional(),
    dealId: id.optional(),
    contactId: id.optional(),
    to: addresses,
    cc: addresses.default([]),
    bcc: addresses.default([]),
    subject: z.string().trim().max(500).default(''),
    body: z.string().max(100_000).default(''),
    attachmentIds: z.array(id).max(20).default([]),
    send: z.boolean(),
  })
  .refine((v) => !v.send || v.to.length > 0, { path: ['to'], message: 'Add at least one recipient' });
export type ComposeInput = z.input<typeof composeInput>;

export const messageStatus = z.enum(['QUEUED', 'SENT', 'DELIVERED', 'READ', 'RECEIVED', 'FAILED']);
export const message = z.object({
  id,
  channel: z.string(),
  direction,
  status: messageStatus,
  body: z.string(),
  templateName: z.string().nullable(),
  error: z.string().nullable(),
  sentAt: isoDate,
});
export type Message = z.infer<typeof message>;
export const conversation = z.object({
  lead: ref,
  phone: z.string().nullable(),
  last: message,
  unanswered: z.boolean(),
});
export type Conversation = z.infer<typeof conversation>;
export const sendMessageInput = z
  .object({ leadId: id, body: z.string().trim().max(4000).default(''), templateName: z.string().max(200).optional() })
  .refine((v) => v.body || v.templateName, { path: ['body'], message: 'Write a message first' });

export const notification = z.object({
  id,
  type: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  link: z.string().nullable(),
  readAt: isoDate.nullable(),
  createdAt: isoDate,
});
export type Notification = z.infer<typeof notification>;
export const notificationQuery = pageQuery.extend({ unread: flag.optional() });
