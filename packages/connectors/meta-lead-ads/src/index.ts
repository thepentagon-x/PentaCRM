import {
  ProviderError,
  answerChallenge,
  defineConnector,
  graph,
  metaErrorCode,
  metaSecrets,
  readSigned,
  type IncomingEvent,
  type IncomingLead,
  type LeadFormInfo,
  type Session,
} from '@pentacrm/connector-sdk';
import { z } from 'zod';

const config = z.strictObject({
  pageId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, 'Enter the number of the page'),
});
type S = Session<z.infer<typeof config>>;
const access = (s: S) => ({ token: s.secrets.apiToken ?? '', appSecret: s.secrets.appSecret ?? '' });

const id = z.union([z.string(), z.number()]).transform(String);
const metaLead = z.object({
  id,
  created_time: z.string().optional(),
  form_id: id.optional(),
  campaign_id: id.optional(),
  campaign_name: z.string().optional(),
  adset_id: id.optional(),
  adset_name: z.string().optional(),
  is_organic: z.boolean().optional(),
  field_data: z.array(z.object({ name: z.string(), values: z.array(z.string()).default([]) })).default([]),
});
type MetaLead = z.infer<typeof metaLead>;
const BASIC = 'created_time,id,form_id,is_organic,field_data';
const WITH_AD = `${BASIC},campaign_id,campaign_name,adset_id,adset_name`;

/** Reading the campaign needs access to the ad account. Without it the lead still arrives. */
async function withAdFields<T>(read: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await read(WITH_AD);
  } catch (error) {
    const code = metaErrorCode(error);
    if (code === null || !(code === 10 || code === 100 || (code >= 200 && code < 300))) throw error;
    return read(BASIC);
  }
}

/** Meta's names for its ready-made questions, in capitals in a form and in small letters in an answer. */
const KNOWN = {
  fullName: ['full_name'],
  email: ['email', 'work_email'],
  phone: ['phone_number', 'phone', 'work_phone_number'],
  company: ['company_name'],
  jobTitle: ['job_title'],
} as const;
const NAME_PARTS = ['first_name', 'last_name'];
const ALL_KNOWN = new Set<string>([...Object.values(KNOWN).flat(), ...NAME_PARTS]);

export function toLead(lead: MetaLead): IncomingLead {
  const answers = lead.field_data.flatMap((f) => {
    const answer = f.values.join(', ').trim();
    return answer ? [{ key: f.name, question: f.name.replaceAll('_', ' '), answer }] : [];
  });
  const used = new Set<string>();
  const take = (names: readonly string[]) => {
    const found = names.map((n) => answers.find((a) => a.key === n)).find((a) => a !== undefined);
    if (found) used.add(found.key);
    return found?.answer ?? null;
  };
  const parts = NAME_PARTS.map((n) => take([n])).filter((p) => p !== null);
  const known = {
    fullName: take(KNOWN.fullName) ?? (parts.length > 0 ? parts.join(' ') : null),
    email: take(KNOWN.email),
    phone: take(KNOWN.phone),
    company: take(KNOWN.company),
    jobTitle: take(KNOWN.jobTitle),
  };
  // Meta writes +0000, which is not the format JavaScript promises to read.
  const at = lead.created_time ? new Date(lead.created_time.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : null;
  return {
    ...known,
    answers: answers.filter((a) => !used.has(a.key)),
    submittedAt: at && !Number.isNaN(at.getTime()) ? at : null,
    source: 'meta_lead_ads',
    adPlatform: lead.is_organic ? null : 'meta_ads',
    campaign: lead.campaign_id ? { externalId: lead.campaign_id, name: lead.campaign_name ?? null } : null,
    adGroup: lead.adset_name ?? lead.adset_id ?? null,
    touch: {},
  };
}

const event = (lead: MetaLead, isTest = false): IncomingEvent => ({ externalId: lead.id, isTest, payload: { lead } });
/** From a webhook only the ID is known. From a sync the whole lead is. */
const stored = z.union([z.object({ lead: metaLead }), z.object({ leadId: id })]);
const notification = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({ field: z.string(), value: z.object({ leadgen_id: id.optional(), page_id: id.optional() }) }),
          )
          .default([]),
      }),
    )
    .default([]),
});

// ───────────── Forms ─────────────
const formPage = z.object({
  data: z.array(
    z.object({
      id,
      name: z.string().default(''),
      status: z.string().optional(),
      questions: z
        .array(z.object({ key: z.string(), label: z.string().optional(), type: z.string().optional() }))
        .default([]),
    }),
  ),
  paging: z.object({ next: z.string().optional(), cursors: z.object({ after: z.string() }).optional() }).optional(),
});
/** Everything about the page itself asks for the page's own token, which the saved one gives access to. */
async function pageAccess(s: S) {
  const page = await graph(s, access(s), s.config.pageId, {
    schema: z.object({ name: z.string(), access_token: z.string().optional() }),
    query: { fields: 'name,access_token' },
    explain: (code) => (code === 100 ? 'Meta does not know this page, or the token has no access to it' : undefined),
  });
  return { name: page.name, access: { ...access(s), token: page.access_token ?? access(s).token } };
}
async function forms(s: S): Promise<LeadFormInfo[]> {
  const { access: token } = await pageAccess(s);
  const all: LeadFormInfo[] = [];
  let after: string | undefined;
  // ponytail: at most 500 forms. Nobody maps more by hand.
  for (let page = 0; page < 5; page++) {
    const answer = await graph(s, token, `${s.config.pageId}/leadgen_forms`, {
      schema: formPage,
      query: { fields: 'id,name,status,questions', limit: '100', ...(after ? { after } : {}) },
    });
    for (const f of answer.data)
      all.push({
        id: f.id,
        name: f.name || f.id,
        isActive: f.status === 'ACTIVE',
        questions: f.questions.map((q) => ({
          key: q.key,
          label: q.label ?? q.key.replaceAll('_', ' '),
          isKnown: ALL_KNOWN.has(q.key),
        })),
      });
    after = answer.paging?.next ? answer.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return all;
}

// ───────────── Sync ─────────────
const leadPage = z.object({ data: z.array(metaLead), paging: formPage.shape.paging });
const position = z.object({
  since: z.number(),
  /** Set while a sync is under way. */
  run: z.object({ startedAt: z.number(), forms: z.array(z.string()), after: z.string().optional() }).optional(),
});
const FIRST_SYNC = 7 * 86_400;
/** Leads can become readable a little after their own time. The CRM ignores the ones it has. */
const OVERLAP = 3600;
async function fetchLeads(s: S, cursor: string | null) {
  const now = Math.floor(Date.now() / 1000);
  const at = cursor ? position.parse(JSON.parse(cursor)) : { since: now - FIRST_SYNC };
  const run = at.run ?? { startedAt: now, forms: (await forms(s)).map((f) => f.id) };
  const [form, ...rest] = run.forms;
  if (!form) return { events: [], cursor: JSON.stringify({ since: run.startedAt - OVERLAP }), hasMore: false };
  const page = await withAdFields((fields) =>
    graph(s, access(s), `${form}/leads`, {
      schema: leadPage,
      query: {
        fields,
        limit: '100',
        filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: at.since }]),
        ...(run.after ? { after: run.after } : {}),
      },
    }),
  );
  const after = page.paging?.next ? page.paging.cursors?.after : undefined;
  const next = after ? { ...run, after } : { startedAt: run.startedAt, forms: rest };
  return {
    events: page.data.map((lead) => event(lead)),
    cursor: JSON.stringify({ since: at.since, run: next }),
    hasMore: true,
  };
}

const sampleLead = (): MetaLead => ({
  id: `sample-${crypto.randomUUID()}`,
  created_time: new Date().toISOString(),
  form_id: '1000001',
  campaign_id: '120200000000001',
  campaign_name: 'Sample campaign',
  field_data: [
    { name: 'full_name', values: ['Sample Person'] },
    { name: 'email', values: ['sample.person@example.com'] },
    { name: 'how_many_people_work_with_you?', values: ['20 to 50'] },
  ],
});
const sample = () => event(sampleLead(), true);

export const metaLeadAds = defineConnector({
  key: 'meta-lead-ads',
  version: '1.0.0',
  name: 'Meta lead ads',
  description: 'Receives the answers people give in instant forms on Facebook and Instagram.',
  category: 'advertising',
  scope: 'workspace',
  capabilities: ['webhooks', 'leads', 'sync'],
  configFields: [
    {
      key: 'pageId',
      label: 'Facebook page ID',
      type: 'text',
      required: true,
      help: 'On the page: About, Page transparency.',
    },
    {
      key: 'apiToken',
      label: 'Access token',
      type: 'secret',
      required: true,
      help: 'From a system user in Meta Business settings who may manage the page and its leads. Permissions: leads_retrieval, pages_show_list, pages_read_engagement, pages_manage_metadata, pages_manage_ads.',
    },
    ...metaSecrets,
  ],
  config,
  live: {
    async check(s) {
      const page = await pageAccess(s);
      // Repeating this changes nothing. Without it Meta sends no events for the page.
      await graph(s, page.access, `${s.config.pageId}/subscribed_apps`, {
        method: 'POST',
        schema: z.object({ success: z.boolean() }),
        json: { subscribed_fields: ['leadgen'] },
      });
      return { account: page.name };
    },
    webhooks: {
      challenge: (s, query) => answerChallenge(s.secrets.verifyToken, query),
      receive(s, request) {
        const body = notification.safeParse(readSigned(s.secrets.appSecret, request));
        if (!body.success) throw new ProviderError('rejected', 'The event has an unknown shape');
        if (body.data.object !== 'page') return [];
        return body.data.entry
          .flatMap((e) => e.changes)
          .flatMap(({ field, value }) =>
            // One app can serve several pages. Only the connected one belongs to this CRM.
            field === 'leadgen' && value.leadgen_id && value.page_id === s.config.pageId
              ? [{ externalId: value.leadgen_id, isTest: false, payload: { leadId: value.leadgen_id } }]
              : [],
          );
      },
      sample,
    },
    events: { fetch: fetchLeads },
    leads: {
      async read(s, payload) {
        const event = stored.parse(payload);
        if ('lead' in event) return toLead(event.lead);
        return toLead(
          await withAdFields((fields) =>
            graph(s, access(s), event.leadId, {
              schema: metaLead,
              query: { fields },
              explain: (code) =>
                code === 100 ? 'Meta no longer has this lead, or the token may not read it' : undefined,
            }),
          ),
        );
      },
      forms,
    },
  },
  demo: {
    check: async () => ({}),
    webhooks: {
      receive: () => {
        throw new ProviderError('auth', 'Demo mode takes no events from outside');
      },
      sample,
    },
    events: { fetch: async () => ({ events: [], cursor: 'demo', hasMore: false }) },
    leads: {
      read: async (_s, payload) => toLead(z.object({ lead: metaLead }).parse(payload).lead),
      forms: async () => [
        {
          id: '1000001',
          name: 'Demo: Office checklist',
          isActive: true,
          questions: [
            { key: 'full_name', label: 'Full name', isKnown: true },
            { key: 'email', label: 'Email', isKnown: true },
            { key: 'how_many_people_work_with_you?', label: 'How many people work with you?', isKnown: false },
          ],
        },
      ],
    },
  },
});
