import {
  ProviderError,
  answerChallenge,
  defineConnector,
  graph,
  metaSecrets,
  readSigned,
  type IncomingEvent,
  type MessageTemplate,
  type MessageUpdate,
  type OutgoingMessage,
  type Session,
} from '@pentacrm/connector-sdk';
import { z } from 'zod';

const number = z
  .string()
  .trim()
  .regex(/^\d{5,30}$/, 'Enter the number shown in the Meta app');
const config = z.strictObject({ phoneNumberId: number, businessAccountId: number });
type S = Session<z.infer<typeof config>>;
const access = (s: S) => ({ token: s.secrets.apiToken ?? '', appSecret: s.secrets.appSecret ?? '' });

/** Meta's reasons, in words that say what to do. Its own texts can quote numbers. */
const REASONS: Record<number, string> = {
  131026: 'WhatsApp could not deliver it. The number may not use WhatsApp.',
  131047: 'More than 24 hours since their last message. Use a template.',
  131049: 'WhatsApp held it back, because this person got many marketing messages',
  131050: 'This person stopped marketing messages from you',
  131021: 'You cannot write to your own number',
  131030: 'A test number can only write to the numbers on its list',
  131042: 'WhatsApp needs a payment method for this account',
  132000: 'The template needs a different number of values',
  132001: 'This template does not exist in this language',
  132015: 'This template is paused because of its quality',
  132016: 'This template was turned off by WhatsApp',
  133010: 'This phone number is not registered with WhatsApp',
};
const reason = (code: number) => REASONS[code] ?? `WhatsApp refused the message (code ${code})`;

// ───────────── Events ─────────────
const caption = z.object({ caption: z.string().optional(), filename: z.string().optional() }).optional();
const message = z.object({
  id: z.string().min(1).max(500),
  // Missing when the person hides their number.
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ title: z.string() }).optional(),
      list_reply: z.object({ title: z.string() }).optional(),
    })
    .optional(),
  image: caption,
  video: caption,
  document: caption,
  reaction: z.object({ emoji: z.string().optional() }).optional(),
  referral: z.object({ source_type: z.string().optional(), source_id: z.string().optional() }).optional(),
});
const status = z.object({
  id: z.string().min(1).max(500),
  status: z.string(),
  biz_opaque_callback_data: z.string().optional(),
  errors: z.array(z.object({ code: z.number() })).optional(),
});
const notification = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string(),
              value: z.object({
                metadata: z.object({ phone_number_id: z.string() }).optional(),
                contacts: z
                  .array(
                    z.object({
                      wa_id: z.string().optional(),
                      user_id: z.string().optional(),
                      profile: z.object({ name: z.string().optional() }).optional(),
                    }),
                  )
                  .default([]),
                messages: z.array(message).default([]),
                statuses: z.array(status).default([]),
              }),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});
const stored = z.union([z.object({ message, name: z.string().nullable() }), z.object({ status })]);

const KINDS: Record<string, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Voice message',
  document: 'Document',
  sticker: 'Sticker',
  location: 'Location',
  contacts: 'Contact card',
};
/** What a person sees in the CRM. Files themselves are not fetched: the text says that there is one. */
function bodyOf(m: z.infer<typeof message>): string {
  const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  if (text) return text;
  if (m.type === 'reaction') return m.reaction?.emoji ? `Reacted with ${m.reaction.emoji}` : 'Removed a reaction';
  const file = m.image ?? m.video ?? m.document;
  const kind = KINDS[m.type] ?? 'Unsupported message';
  const detail = [file?.filename, file?.caption].filter(Boolean).join(': ');
  return `[${kind}, open WhatsApp to see it]${detail ? ` ${detail}` : ''}`;
}

const STATUS = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' } as const;
export function read(payload: unknown): MessageUpdate {
  const event = stored.parse(payload);
  if ('status' in event) {
    const { id, status: s, biz_opaque_callback_data: reference, errors } = event.status;
    const code = errors?.[0]?.code;
    return {
      kind: 'status',
      id,
      reference: reference ?? null,
      status: STATUS[s as keyof typeof STATUS],
      error: s === 'failed' ? (code === undefined ? 'WhatsApp could not deliver it' : reason(code)) : null,
    };
  }
  const m = event.message;
  const seconds = Number(m.timestamp);
  return {
    kind: 'message',
    id: m.id,
    from: m.from ? `+${m.from.replace(/\D/g, '')}` : null,
    userId: m.from_user_id ?? null,
    name: event.name,
    body: bodyOf(m),
    sentAt: Number.isFinite(seconds) ? new Date(seconds * 1000) : new Date(),
    ad: m.referral ? { platform: 'meta_ads', id: m.referral.source_id ?? null } : null,
  };
}

const sample = (): IncomingEvent => {
  const id = `sample-${crypto.randomUUID()}`;
  return {
    externalId: id,
    isTest: true,
    payload: {
      name: 'Sample Person',
      message: {
        id,
        from: '12025550123',
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text',
        text: { body: 'Hello, this is a sample message.' },
      },
    },
  };
};

// ───────────── Templates ─────────────
const templatePage = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      language: z.string(),
      status: z.string(),
      components: z
        .array(
          z.object({
            type: z.string(),
            format: z.string().optional(),
            text: z.string().optional(),
            buttons: z.array(z.object({ url: z.string().optional(), type: z.string() })).optional(),
          }),
        )
        .default([]),
    }),
  ),
  paging: z.object({ next: z.string().optional(), cursors: z.object({ after: z.string() }).optional() }).optional(),
});
const GAP = /\{\{\s*(\w+)\s*\}\}/g;
const gaps = (text: string) => [...new Set([...text.matchAll(GAP)].map((m) => m[1] ?? ''))];
/** Only templates that need nothing but text in the body can be filled in here. */
function usable(t: z.infer<typeof templatePage>['data'][number]): MessageTemplate[] {
  const part = (type: string) => t.components.find((c) => c.type.toUpperCase() === type);
  const [header, body, buttons] = [part('HEADER'), part('BODY'), part('BUTTONS')];
  if (t.status !== 'APPROVED' || !body?.text) return [];
  if (header && ((header.format ?? 'TEXT') !== 'TEXT' || gaps(header.text ?? '').length > 0)) return [];
  if (buttons?.buttons?.some((b) => gaps(b.url ?? '').length > 0 || /^(copy_code|otp|flow|catalog)$/i.test(b.type)))
    return [];
  return [{ name: t.name, language: t.language, body: body.text, variables: gaps(body.text) }];
}
async function templates(s: S): Promise<MessageTemplate[]> {
  const all: MessageTemplate[] = [];
  let after: string | undefined;
  // An account can have up to 250 templates, each in several languages.
  for (let page = 0; page < 10; page++) {
    const answer = await graph(s, access(s), `${s.config.businessAccountId}/message_templates`, {
      schema: templatePage,
      query: { fields: 'name,language,status,components', limit: '100', ...(after ? { after } : {}) },
    });
    all.push(...answer.data.flatMap(usable));
    after = answer.paging?.next ? answer.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return all;
}

async function send(s: S, m: OutgoingMessage): Promise<{ id: string }> {
  const content = m.template
    ? {
        type: 'template',
        template: {
          name: m.template.name,
          language: { code: m.template.language },
          components:
            m.template.values.length > 0
              ? [
                  {
                    type: 'body',
                    parameters: m.template.values.map((v) => ({
                      type: 'text',
                      text: v.value,
                      ...(/^\d+$/.test(v.name) ? {} : { parameter_name: v.name }),
                    })),
                  },
                ]
              : [],
        },
      }
    : { type: 'text', text: { body: m.body, preview_url: false } };
  const answer = await graph(s, access(s), `${s.config.phoneNumberId}/messages`, {
    method: 'POST',
    schema: z.object({ messages: z.array(z.object({ id: z.string() })).min(1) }),
    explain: reason,
    json: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: m.to.replace(/\D/g, ''),
      // Comes back with the delivery status, even when this answer gets lost.
      biz_opaque_callback_data: m.reference,
      ...content,
    },
  });
  return { id: answer.messages[0]?.id ?? '' };
}

const DEMO_TEMPLATES: MessageTemplate[] = [
  { name: 'demo_follow_up', language: 'en_US', body: 'Hi {{1}}, is now a good time to talk?', variables: ['1'] },
  { name: 'demo_thank_you', language: 'en_US', body: 'Thank you for your visit.', variables: [] },
];

export const whatsappBusiness = defineConnector({
  key: 'whatsapp-business',
  version: '1.0.0',
  name: 'WhatsApp Business',
  description: 'Sends and receives WhatsApp messages from your business number.',
  category: 'messaging',
  scope: 'workspace',
  capabilities: ['webhooks', 'messages'],
  configFields: [
    {
      key: 'phoneNumberId',
      label: 'Phone number ID',
      type: 'text',
      required: true,
      help: 'In the Meta app: WhatsApp, API setup. This is not the phone number itself.',
    },
    {
      key: 'businessAccountId',
      label: 'WhatsApp Business account ID',
      type: 'text',
      required: true,
      help: 'On the same page.',
    },
    {
      key: 'apiToken',
      label: 'Access token',
      type: 'secret',
      required: true,
      help: 'From a system user in Meta Business settings. Permissions: whatsapp_business_messaging, whatsapp_business_management.',
    },
    ...metaSecrets,
  ],
  config,
  live: {
    async check(s) {
      const phone = await graph(s, access(s), s.config.phoneNumberId, {
        schema: z.object({ display_phone_number: z.string(), verified_name: z.string().optional() }),
        query: { fields: 'display_phone_number,verified_name' },
        explain: (code) => (code === 100 ? 'Meta does not know this phone number ID' : undefined),
      });
      // Repeating this changes nothing. Without it Meta sends no events for the account.
      await graph(s, access(s), `${s.config.businessAccountId}/subscribed_apps`, {
        method: 'POST',
        schema: z.object({ success: z.boolean() }),
        explain: (code) => (code === 100 ? 'Meta does not know this WhatsApp Business account ID' : undefined),
      });
      return { account: [phone.verified_name, phone.display_phone_number].filter(Boolean).join(', ') };
    },
    webhooks: {
      challenge: (s, query) => answerChallenge(s.secrets.verifyToken, query),
      receive(s, request) {
        const body = notification.safeParse(readSigned(s.secrets.appSecret, request));
        if (!body.success) throw new ProviderError('rejected', 'The event has an unknown shape');
        if (body.data.object !== 'whatsapp_business_account') return [];
        return body.data.entry
          .flatMap((e) => e.changes)
          .filter((c) => c.field === 'messages' && c.value.metadata?.phone_number_id === s.config.phoneNumberId)
          .flatMap(({ value }): IncomingEvent[] => [
            ...value.messages.map((m) => ({
              externalId: m.id,
              isTest: false,
              payload: {
                message: m,
                name:
                  value.contacts.find(
                    (c) => (m.from && c.wa_id === m.from) || (c.user_id && c.user_id === m.from_user_id),
                  )?.profile?.name ?? null,
              },
            })),
            ...value.statuses
              .filter((x) => x.status in STATUS)
              .map((x) => ({ externalId: `${x.id}:${x.status}`, isTest: false, payload: { status: x } })),
          ]);
      },
      sample,
    },
    messages: { source: 'whatsapp', read, send, templates },
  },
  demo: {
    check: async () => ({}),
    webhooks: {
      receive: () => {
        throw new ProviderError('auth', 'Demo mode takes no events from outside');
      },
      sample,
    },
    messages: {
      source: 'whatsapp',
      read,
      send: async () => ({ id: `demo-${crypto.randomUUID()}` }),
      templates: async () => DEMO_TEMPLATES,
    },
  },
});
