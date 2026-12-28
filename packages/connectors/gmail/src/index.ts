import { ProviderError, defineConnector, googleOAuth, type EmailPage, type Session } from '@pentacrm/connector-sdk';
import { z } from 'zod';
import { demoEmail } from './demo';
import { buildMime, message, parseMessage } from './mime';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const UPLOAD = 'https://gmail.googleapis.com/upload/gmail/v1/users/me';
/** Mail from before connecting that is still worth having in the CRM. */
const BACKFILL = 'newer_than:30d';
const SKIPPED = ['DRAFT', 'SPAM', 'TRASH', 'CHAT'];

const config = z.strictObject({ clientId: z.string().trim().min(10) });
type Gmail = Session<z.infer<typeof config>>;

const get = <T extends z.ZodType>(s: Gmail, path: string, schema: T, query: Record<string, string> = {}) =>
  s.http(`${API}${path}?${new URLSearchParams(query)}`, { schema, token: s.secrets.accessToken }).catch(explain);

/** Gmail also uses 403 for its limits, where waiting helps, and for missing access, where it does not. */
function explain(error: unknown): never {
  if (error instanceof ProviderError && error.details.status === 403) {
    const body = z
      .object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })).default([]) }) })
      .safeParse(error.details.body).data;
    if (body?.error.errors.some((e) => /rateLimit|dailyLimit|quota/i.test(e.reason)))
      throw new ProviderError('rate_limit', 'Gmail asked us to slow down', error.details);
    throw new ProviderError('auth', 'Gmail refused access. Check that the Gmail API is on, then connect again.');
  }
  throw error;
}

const profile = z.object({ emailAddress: z.string(), historyId: z.string() });
const ids = z.array(z.object({ id: z.string() })).default([]);
const list = z.object({ messages: ids, nextPageToken: z.string().optional() });
const history = z.object({
  history: z
    .array(z.object({ messagesAdded: z.array(z.object({ message: z.object({ id: z.string() }) })).default([]) }))
    .default([]),
  nextPageToken: z.string().optional(),
  historyId: z.string(),
});
/** Reading older mail page by page, or following the changes since a point in time. */
const cursorSchema = z.object({ mode: z.enum(['list', 'history']), from: z.string(), page: z.string().optional() });
type Cursor = z.infer<typeof cursorSchema>;

async function readMessages(s: Gmail, messageIds: string[]) {
  const rows = [];
  // Five at a time stays far below Gmail's limit for each user.
  for (let i = 0; i < messageIds.length; i += 5)
    rows.push(
      ...(await Promise.all(
        messageIds.slice(i, i + 5).map((id) =>
          get(s, `/messages/${encodeURIComponent(id)}`, message, { format: 'full' }).catch((error: unknown) => {
            // Deleted since the list was made.
            if (error instanceof ProviderError && error.details.status === 404) return null;
            throw error;
          }),
        ),
      )),
    );
  return rows
    .filter((m) => m !== null)
    .filter((m) => !m.labelIds.some((l) => SKIPPED.includes(l)))
    .map(parseMessage)
    .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
}

const page = (messages: EmailPage['messages'], next: Cursor, hasMore: boolean, isBackfill: boolean): EmailPage => ({
  messages,
  cursor: JSON.stringify(next),
  hasMore,
  isBackfill,
});

async function readPage(s: Gmail, saved: string | null): Promise<EmailPage> {
  let cursor: Cursor;
  if (saved) cursor = cursorSchema.parse(JSON.parse(saved));
  // Noted before listing, so mail that arrives meanwhile is picked up afterwards.
  else cursor = { mode: 'list', from: (await get(s, '/profile', profile)).historyId };

  if (cursor.mode === 'list') {
    const answer = await get(s, '/messages', list, {
      q: BACKFILL,
      maxResults: '50',
      ...(cursor.page ? { pageToken: cursor.page } : {}),
    });
    const messages = await readMessages(
      s,
      answer.messages.map((m) => m.id),
    );
    const next: Cursor = answer.nextPageToken
      ? { ...cursor, page: answer.nextPageToken }
      : { mode: 'history', from: cursor.from };
    return page(messages, next, true, true);
  }

  let answer: z.infer<typeof history>;
  try {
    answer = await get(s, '/history', history, {
      startHistoryId: cursor.from,
      historyTypes: 'messageAdded',
      maxResults: '100',
      ...(cursor.page ? { pageToken: cursor.page } : {}),
    });
  } catch (error) {
    // Google keeps this history for about a week. After that the only way back is to read the list again.
    if (error instanceof ProviderError && error.details.status === 404) return readPage(s, null);
    throw error;
  }
  const added = [...new Set(answer.history.flatMap((h) => h.messagesAdded.map((m) => m.message.id)))];
  const next: Cursor = answer.nextPageToken
    ? { ...cursor, page: answer.nextPageToken }
    : { mode: 'history', from: answer.historyId };
  return page(await readMessages(s, added), next, !!answer.nextPageToken, false);
}

const sent = z.object({ id: z.string(), threadId: z.string() });

export const gmail = defineConnector<z.infer<typeof config>>({
  key: 'gmail',
  version: '1.0.0',
  name: 'Gmail',
  description: 'Send and receive email from your own mailbox, next to the leads it is about.',
  category: 'email',
  scope: 'user',
  capabilities: ['email', 'sync'],
  configFields: [
    {
      key: 'clientId',
      label: 'Google client ID',
      type: 'text',
      required: true,
      help: 'From a web application client in Google Cloud. Set once for the whole team.',
    },
    { key: 'clientSecret', label: 'Google client secret', type: 'secret', required: true },
  ],
  config,
  // The smallest access that can read and send. Nothing in the mailbox is changed or deleted.
  oauth: googleOAuth(['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send']),
  live: {
    check: async (s) => ({ account: (await get(s, '/profile', profile)).emailAddress }),
    email: {
      readPage,
      async readAttachment(s, messageId, attachmentId) {
        const { data } = await get(
          s,
          `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
          z.object({ data: z.string() }),
        );
        return Buffer.from(data, 'base64url');
      },
      async send(s, email) {
        if (email.mayExist) {
          const found = await get(s, '/messages', z.object({ messages: z.array(sent).default([]) }), {
            q: `rfc822msgid:${email.rfcMessageId.replace(/[<>]/g, '')}`,
          });
          if (found.messages[0]) return found.messages[0];
        }
        const boundary = `penta-${crypto.randomUUID()}`;
        const metadata = JSON.stringify(email.threadId ? { threadId: email.threadId } : {});
        return s
          .http(`${UPLOAD}/messages/send?uploadType=multipart`, {
            method: 'POST',
            schema: sent,
            token: s.secrets.accessToken,
            timeoutMs: 120_000,
            headers: { 'content-type': `multipart/related; boundary=${boundary}` },
            body: Buffer.concat([
              Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
              Buffer.from(`--${boundary}\r\ncontent-type: message/rfc822\r\n\r\n`),
              await buildMime(email),
              Buffer.from(`\r\n--${boundary}--`),
            ]),
          })
          .catch(explain);
      },
    },
  },
  demo: { check: async () => ({}), email: demoEmail },
});
