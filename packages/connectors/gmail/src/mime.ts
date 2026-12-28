import type { IncomingEmail, OutgoingEmail } from '@pentacrm/connector-sdk';
import { createTransport } from 'nodemailer';
import addressParser from 'nodemailer/lib/addressparser';
import { z } from 'zod';

const header = z.object({ name: z.string(), value: z.string() });
const partFields = z.object({
  mimeType: z.string().default(''),
  filename: z.string().default(''),
  headers: z.array(header).default([]),
  body: z
    .object({ attachmentId: z.string().optional(), size: z.number().default(0), data: z.string().optional() })
    .default({ size: 0 }),
});
export type Part = z.infer<typeof partFields> & { parts: Part[] };
const part: z.ZodType<Part> = partFields.extend({ parts: z.lazy(() => z.array(part)).default([]) });
/** One message as Gmail returns it with `format=full`. */
export const message = z.object({
  id: z.string(),
  threadId: z.string(),
  labelIds: z.array(z.string()).default([]),
  internalDate: z.string(),
  payload: part,
});

const headerOf = (p: Part, name: string) => p.headers.find((h) => h.name.toLowerCase() === name)?.value ?? '';
/** Every part of the message, however deeply nested. */
const flatten = (p: Part): Part[] => [p, ...p.parts.flatMap(flatten)];

function textOf(p: Part | undefined): string {
  if (!p?.body.data) return '';
  const data = Buffer.from(p.body.data, 'base64url');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    const charset = /charset="?([^";\s]+)/i.exec(headerOf(p, 'content-type'))?.[1] ?? 'windows-1252';
    try {
      return new TextDecoder(charset).decode(data);
    } catch {
      return new TextDecoder().decode(data);
    }
  }
}
const people = (value: string) =>
  addressParser(value, { flatten: true }).flatMap((a) =>
    a.address?.includes('@') ? [{ address: a.address.toLowerCase(), name: a.name || undefined }] : [],
  );
const addresses = (value: string) => people(value).map((p) => p.address);
const plain = (html: string) =>
  html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .trim();

export function parseMessage(m: z.infer<typeof message>): IncomingEmail {
  const parts = flatten(m.payload);
  const body = (type: string) => textOf(parts.find((p) => p.mimeType === type && !p.filename));
  const html = body('text/html');
  const head = (name: string) => headerOf(m.payload, name);
  const auto = head('auto-submitted');
  return {
    id: m.id,
    threadId: m.threadId,
    rfcMessageId: head('message-id') || null,
    from: people(head('from'))[0] ?? { address: 'unknown' },
    to: addresses(head('to')),
    cc: addresses(head('cc')),
    bcc: addresses(head('bcc')),
    subject: head('subject'),
    text: body('text/plain') || plain(html),
    html: html || null,
    sentAt: new Date(Number(m.internalDate)),
    isSent: m.labelIds.includes('SENT'),
    isUnread: m.labelIds.includes('UNREAD'),
    isAutomated:
      (auto !== '' && auto.toLowerCase() !== 'no') ||
      /bulk|list|junk/i.test(head('precedence')) ||
      head('list-id') !== '' ||
      head('list-unsubscribe') !== '' ||
      /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+@.-]|$)/i.test(
        people(head('from'))[0]?.address ?? '',
      ),
    attachments: parts.flatMap((p) =>
      p.filename && p.body.attachmentId
        ? [{ id: p.body.attachmentId, fileName: p.filename, contentType: p.mimeType, sizeBytes: p.body.size }]
        : [],
    ),
  };
}

const composer = createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

/** The complete message as sent over the wire. The library encodes headers, so a subject cannot add one. */
export async function buildMime(email: OutgoingEmail): Promise<Buffer> {
  const { message: raw } = await composer.sendMail({
    messageId: email.rfcMessageId,
    from: { name: email.from.name ?? '', address: email.from.address },
    to: email.to,
    cc: email.cc,
    bcc: email.bcc,
    // Gmail reads the recipients from the message itself, then removes this header.
    keepBcc: true,
    subject: email.subject,
    text: email.text,
    html: email.html ?? undefined,
    inReplyTo: email.references.at(-1),
    references: email.references,
    attachments: email.attachments.map((a) => ({
      filename: a.fileName,
      contentType: a.contentType,
      content: a.content,
    })),
    // Content is always passed in. Nothing in a message may name a file or address to read.
    disableFileAccess: true,
    disableUrlAccess: true,
  } as Parameters<typeof composer.sendMail>[0]);
  return raw as Buffer;
}
