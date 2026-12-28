import { ProviderError, defineConnector, type IncomingEvent, type IncomingLead } from '@pentacrm/connector-sdk';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const text = z.string().max(5000);
/** Google asks receivers to ignore fields they do not know, so new ones do not break this. */
const webhookLead = z.object({
  lead_id: z.string().min(1).max(500),
  google_key: z.string().max(500).optional(),
  is_test: z.boolean().optional(),
  user_column_data: z
    .array(z.object({ column_id: text.optional(), column_name: text.optional(), string_value: text.optional() }))
    .max(200)
    .default([]),
  form_id: z.union([z.string(), z.number()]).optional(),
  campaign_id: z.union([z.string(), z.number()]).optional(),
  adgroup_id: z.union([z.string(), z.number()]).optional(),
  creative_id: z.union([z.string(), z.number()]).optional(),
  asset_group_id: z.union([z.string(), z.number()]).optional(),
  gcl_id: z.string().max(500).optional(),
  lead_submit_time: z.string().max(60).optional(),
  lead_source: z.string().max(60).optional(),
});
type WebhookLead = z.infer<typeof webhookLead>;

/** IDs are 64-bit numbers. The largest do not fit in a JavaScript number, so those keep their digits as text. */
const parseJson = (body: Buffer): unknown =>
  (JSON.parse as (s: string, reviver: (k: string, v: unknown, c: { source?: string }) => unknown) => unknown)(
    body.toString('utf8'),
    (_key, value, context) =>
      typeof value === 'number' && !Number.isSafeInteger(value) ? (context.source ?? String(value)) : value,
  );
const digest = (value: string) => createHash('sha256').update(value).digest();
/** Takes the same time whether the first or the last letter is wrong. */
const isSame = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const FIELDS = {
  fullName: ['FULL_NAME'],
  email: ['EMAIL', 'WORK_EMAIL'],
  phone: ['PHONE_NUMBER', 'WORK_PHONE'],
  company: ['COMPANY_NAME'],
  jobTitle: ['JOB_TITLE'],
} as const;
const idOf = (v: string | number | undefined) => (v === undefined || v === 0 || v === '' ? null : String(v));
const titled = (id: string) =>
  id
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase());

export function toLead(input: unknown): IncomingLead {
  const lead = webhookLead.parse(input);
  const columns = lead.user_column_data.flatMap((c) => {
    const answer = c.string_value?.trim();
    return answer ? [{ id: c.column_id ?? '', name: c.column_name, answer }] : [];
  });
  const used = new Set<object>();
  const take = (ids: readonly string[]) => {
    const found = ids.map((id) => columns.find((c) => c.id === id)).find((c) => c !== undefined);
    if (found) used.add(found);
    return found?.answer ?? null;
  };
  const parts = [take(['FIRST_NAME']), take(['LAST_NAME'])].filter((p) => p !== null);
  const known = {
    fullName: take(FIELDS.fullName) ?? (parts.length > 0 ? parts.join(' ') : null),
    email: take(FIELDS.email),
    phone: take(FIELDS.phone),
    company: take(FIELDS.company),
    jobTitle: take(FIELDS.jobTitle),
  };
  const submitted = lead.lead_submit_time ? new Date(lead.lead_submit_time) : null;
  const campaign = idOf(lead.campaign_id);
  return {
    ...known,
    answers: columns.filter((c) => !used.has(c)).map((c) => ({ question: c.name ?? titled(c.id), answer: c.answer })),
    submittedAt: submitted && !Number.isNaN(submitted.getTime()) ? submitted : null,
    source: 'google_lead_form',
    adPlatform: 'google_ads',
    campaign: campaign ? { externalId: campaign, name: null } : null,
    adGroup: idOf(lead.adgroup_id),
    touch: { gclid: lead.gcl_id ?? null, googleLeadId: lead.lead_id },
  };
}

const event = ({ google_key: _key, ...payload }: WebhookLead): IncomingEvent => ({
  externalId: payload.lead_id,
  isTest: payload.is_test ?? false,
  payload,
});
/** The example in the documentation of the CRM, with invented values. */
const sample = () =>
  event({
    lead_id: `sample-${crypto.randomUUID()}`,
    is_test: true,
    user_column_data: [
      { column_id: 'FULL_NAME', column_name: 'Full Name', string_value: 'Sample Person' },
      { column_id: 'EMAIL', column_name: 'User Email', string_value: 'sample.person@example.com' },
      { column_id: 'COMPANY_NAME', column_name: 'Company Name', string_value: 'Sample Company' },
      { column_id: 'PREFERRED_CONTACT_TIME', string_value: 'In the morning' },
    ],
    form_id: 40000000000,
    campaign_id: 123456789,
    gcl_id: 'sample-click-id',
    lead_submit_time: new Date().toISOString(),
    lead_source: 'LEAD_FORM',
  });
const read = async (_session: unknown, payload: unknown) => toLead(payload);

export const googleAdsLeadForms = defineConnector({
  key: 'google-ads-lead-forms',
  version: '1.0.0',
  name: 'Google Ads lead forms',
  description: 'Receives the answers people give in a lead form ad, the moment they send it.',
  category: 'advertising',
  scope: 'workspace',
  capabilities: ['webhooks', 'leads'],
  configFields: [
    {
      key: 'googleKey',
      label: 'Webhook key',
      type: 'secret',
      required: true,
      help: 'A long random text you choose. Enter the same one as the key in the lead form in Google Ads.',
    },
  ],
  config: z.strictObject({}),
  live: {
    // Google calls us, so there is nobody to ask. The page shows when the last event came.
    async check(s) {
      if ((s.secrets.googleKey ?? '').length < 16)
        throw new ProviderError('rejected', 'Use a webhook key of at least 16 characters');
      return {};
    },
    webhooks: {
      receive(s, request) {
        let body: unknown;
        try {
          body = parseJson(request.body);
        } catch {
          throw new ProviderError('rejected', 'The request is not JSON');
        }
        // The key comes first, so a stranger learns nothing about what is expected.
        const given = z.object({ google_key: z.string() }).safeParse(body).data?.google_key ?? '';
        if (!s.secrets.googleKey || !isSame(given, s.secrets.googleKey))
          throw new ProviderError('auth', 'The webhook key does not match');
        const lead = webhookLead.safeParse(body);
        if (!lead.success) throw new ProviderError('rejected', 'The lead is missing its ID or has an unknown shape');
        return [event(lead.data)];
      },
      sample,
    },
    leads: { read },
  },
  demo: {
    check: async () => ({}),
    webhooks: {
      receive: () => {
        throw new ProviderError('auth', 'Demo mode takes no events from outside');
      },
      sample,
    },
    leads: { read },
  },
});
