import type { EmailOperations } from '@pentacrm/connector-sdk';

/** A pretend mailbox: the first sync brings one new email, and sending always works. */
export const demoEmail: EmailOperations<unknown> = {
  readPage: async (session, cursor) => ({
    cursor: 'demo',
    hasMore: false,
    isBackfill: false,
    messages: cursor
      ? []
      : [
          {
            id: `demo-${session.account}`,
            threadId: `demo-${session.account}`,
            rfcMessageId: `<demo-${session.account}>`,
            from: { address: 'nadia.frost@example.com', name: 'Nadia Frost' },
            to: [session.account ?? 'you@example.com'],
            cc: [],
            bcc: [],
            subject: 'Demo: question about your services',
            text: 'Hello,\n\nThis message comes from the built-in demo mailbox. No real email was read.\n\nNadia',
            html: null,
            sentAt: new Date(),
            isSent: false,
            isUnread: true,
            isAutomated: false,
            attachments: [],
          },
        ],
  }),
  readAttachment: async () => Buffer.from('Demo file'),
  send: async (_session, email) => ({
    id: `demo-${email.rfcMessageId}`,
    threadId: email.threadId ?? `demo-${email.rfcMessageId}`,
  }),
};
