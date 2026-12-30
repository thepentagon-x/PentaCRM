/** The AI buttons on the pages. Each sends the facts it needs along, so Claude has nothing to look up. */
import type Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import * as c from '@pentacrm/contracts';
import { SYSTEM_ACTOR, addDays, dayIn, requirePermission, startOfDay, type Actor } from '@pentacrm/domain';
import { z } from 'zod';
import { FILL, assertManage, checkAutomation } from '../automations';
import { addAudit, iso, requireUser, settingsOf, type Ctx, type Deps } from '../context';
import { check } from '../custom-fields';
import { listDeals } from '../deals';
import { getThread } from '../emails';
import { getLead, listLeads } from '../leads';
import { listConversations } from '../messages';
import { listTasks } from '../tasks';
import { getLookups } from '../workspace';
import { askForData, askForText, failWith, monthOf, requireAi } from './claude';
import {
  conversation,
  dealRow,
  factsText,
  leadRow,
  recordFacts,
  taskRow,
  threadConversation,
  timelineFacts,
} from './data';
import { isAccountProblem, problemIn } from './problems';
import { AUTOMATION, BRIEFING, DETAILS, DRAFT, SORT, SUMMARY } from './prompts';
import { contextText } from './tools';
import { knownLinks } from './chat';

const block = (name: string, text: string) => `<${name}>\n${text}\n</${name}>`;
const ask = (...parts: string[]) => [{ role: 'user' as const, content: parts.join('\n\n') }];

export async function summarise(ctx: Ctx, record: z.output<typeof c.summaryInput>): Promise<{ text: string }> {
  await requireAi(ctx, 'summary');
  const { text: context, timezone } = await contextText(ctx, record);
  const [facts, history, messages] = await Promise.all([
    recordFacts(ctx, record),
    timelineFacts(ctx, record),
    conversation(ctx, { [`${record.type}Id`]: record.id }),
  ]);
  const text = await askForText(ctx, {
    feature: 'summary',
    system: SUMMARY,
    effort: 'medium',
    messages: ask(
      context,
      block('crm_data', [facts, history, { messages }].map((part) => factsText(part, timezone)).join('\n')),
    ),
  });
  return { text: knownLinks(text, '') };
}

/** Text for the message box. Nothing is saved or sent: that stays with the person who reads it. */
export async function draftMessage(ctx: Ctx, input: z.output<typeof c.draftInput>): Promise<{ text: string }> {
  requirePermission(ctx.actor, 'records.write');
  await requireAi(ctx, 'draft');
  const { threadId, leadId, dealId, contactId, channel, goal } = input;
  const thread = threadId ? await getThread(ctx, threadId) : null;
  const record: c.AiRecord | null =
    [
      { type: 'lead' as const, id: leadId ?? thread?.lead?.id },
      { type: 'deal' as const, id: dealId ?? thread?.deal?.id },
      { type: 'contact' as const, id: contactId ?? thread?.contact?.id },
    ].flatMap(({ type, id }) => (id ? [{ type, id }] : []))[0] ?? null;
  const { timezone, defaultCurrency, name: company } = await settingsOf(ctx.db);
  const messages = threadId
    ? await threadConversation(ctx, threadId)
    : record
      ? await conversation(ctx, { [`${record.type}Id`]: record.id })
      : [];
  const facts = record ? customerFacts(await recordFacts(ctx, record)) : { participants: thread?.participants };
  const now = new Date();
  const context = {
    today: dayIn(now, timezone),
    writtenBy: ctx.actor.name,
    company,
    currency: defaultCurrency,
    channel,
    goal: goal || (messages?.length ? "answer the customer's last message" : 'make first contact about their enquiry'),
  };
  const text = await askForText(ctx, {
    feature: 'draft',
    system: DRAFT,
    effort: 'medium',
    messages: ask(
      block('context', factsText(context, timezone)),
      block('crm_data', [facts, { messages }].map((part) => factsText(part, timezone)).join('\n')),
    ),
  });
  return { text };
}
/** Only what the customer may know. Scores, stages, reasons and who works on it stay inside. */
function customerFacts(facts: Awaited<ReturnType<typeof recordFacts>>) {
  const inside = new Set([
    'aiLabel',
    'aiReason',
    'stage',
    'tags',
    'lostReason',
    'probability',
    'assignedTo',
    'otherFields',
    'id',
    'leads',
    'deals',
    'lead',
    'source',
    'campaign',
  ]);
  return Object.fromEntries(Object.entries(facts).filter(([key]) => !inside.has(key)));
}

// ───────────── Lead sorting ─────────────

const sortAnswer = z.object({ label: z.enum(['hot', 'normal', 'low', 'spam']), reason: z.string() });

/**
 * The words of the enquiry only: what says something about the person must not decide. Whoever calls this has checked
 * that the lead may be read.
 */
async function enquiryOf(ctx: Ctx, lead: c.Lead): Promise<string> {
  const { aiReadsMessages } = await settingsOf(ctx.db);
  const first = { orderBy: { createdAt: 'asc' } } as const;
  const [fields, email, message] = await Promise.all([
    ctx.db.customFieldDefinition.findMany({ where: { recordType: 'LEAD', isActive: true } }),
    ctx.db.emailMessage.findFirst({ where: { thread: { leadId: lead.id }, direction: 'INBOUND' }, ...first }),
    ctx.db.message.findFirst({ where: { leadId: lead.id, direction: 'INBOUND' }, ...first }),
  ]);
  const answers = Object.entries(lead.customFields).flatMap(([key, value]) => {
    const field = fields.find((f) => f.key === key);
    return field && value !== null && value !== '' ? [`${field.label}: ${String(value)}`] : [];
  });
  const messages = aiReadsMessages ? [email?.bodyText, message?.body] : [];
  return [lead.description, ...answers, ...messages].filter(Boolean).join('\n').slice(0, 6000);
}

/** The shape alone. The library would check the answer as well, but reports a wrong one like a lost connection. */
function shapeOf(schema: z.ZodType): Anthropic.JSONOutputFormat {
  const { type, schema: json } = zodOutputFormat(schema);
  return { type, schema: json };
}

export async function sortLead(ctx: Ctx, id: string): Promise<{ label: c.AiLabel; reason: string }> {
  requirePermission(ctx.actor, 'records.write');
  await requireAi(ctx, 'sorting');
  const lead = await getLead(ctx, id);
  const enquiry = await enquiryOf(ctx, lead);
  const { label, reason } = enquiry
    ? await askForData(
        ctx,
        {
          feature: 'sorting',
          system: SORT,
          effort: 'low',
          format: shapeOf(sortAnswer),
          messages: ask(block('crm_data', factsText({ enquiry }, 'UTC'))),
        },
        sortAnswer,
      )
    : { label: 'normal' as const, reason: 'There is no message to judge yet' };
  const result = { label: label.toUpperCase() as c.AiLabel, reason: reason.trim().slice(0, 200) };
  await ctx.db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id }, data: { aiLabel: result.label, aiReason: result.reason } });
    await addAudit(tx, ctx, 'lead.ai_sorted', id, { label: result.label });
  });
  return result;
}

const SORTER: Actor = { ...SYSTEM_ACTOR, name: 'AI' };
/** For the worker, after a lead arrives. Does nothing unless an admin turned it on. */
export async function sortNewLead(deps: Deps, id: string): Promise<void> {
  const ctx: Ctx = { ...deps, actor: SORTER };
  if (!deps.claude) return;
  const { settings, state } = await monthOf(ctx);
  if (!settings.aiSortsNewLeads || !settings.aiEnabled || state === 'REACHED') return;
  const lead = await deps.db.lead.findFirst({ where: { id, archivedAt: null, aiLabel: null } });
  if (!lead || !(await enquiryOf(ctx, await getLead(ctx, id)))) return;
  try {
    await sortLead(ctx, id);
  } catch (error) {
    const problem = problemIn(error);
    if (!problem) throw error;
    // The admins were told. Trying again helps only with what passes by itself.
    if (isAccountProblem(problem) || !['BUSY', 'OVERLOADED', 'DOWN', 'TIMEOUT', 'CONNECTION'].includes(problem)) return;
    throw error;
  }
}

// ───────────── Suggested details ─────────────

const detailsAnswer = z.object({
  suggestions: z.array(z.object({ field: z.string(), value: z.string(), quote: z.string() })),
});
const EMPTY_FIELDS = { company: 'Company', jobTitle: 'Job title', dealValue: 'Deal value' } as const;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

export async function suggestDetails(ctx: Ctx, id: string): Promise<{ suggestions: c.DetailSuggestion[] }> {
  requirePermission(ctx.actor, 'records.write');
  await requireAi(ctx, 'details');
  const lead = await getLead(ctx, id);
  const custom = (await getLookups(ctx)).customFields.filter(
    (f) => f.recordType === 'LEAD' && (lead.customFields[f.key] ?? '') === '',
  );
  const fixed = Object.entries(EMPTY_FIELDS).filter(([key]) => lead[key as keyof typeof EMPTY_FIELDS] === null);
  const messages = ((await conversation(ctx, { leadId: id })) ?? []).filter((m) => m.from === 'customer');
  const said = [
    { at: lead.enquiredAt, text: lead.description },
    ...messages.map(({ at, text }) => ({ at, text })),
  ].filter((m) => m.text);
  if (said.length === 0 || (fixed.length === 0 && custom.length === 0)) return { suggestions: [] };
  const { timezone } = await settingsOf(ctx.db);
  const fields = [
    ...fixed.map(([field, label]) => ({
      field,
      label,
      type: field === 'dealValue' ? 'NUMBER' : 'TEXT',
      ...(field === 'dealValue' ? { currency: lead.currency } : {}),
    })),
    ...custom.map((f) => ({ field: `cf_${f.key}`, label: f.label, type: f.type, options: f.options })),
  ];
  const answer = await askForData(
    ctx,
    {
      feature: 'details',
      system: DETAILS,
      effort: 'low',
      format: shapeOf(detailsAnswer),
      messages: ask(block('fields', factsText(fields, timezone)), block('crm_data', factsText(said, timezone, 24_000))),
    },
    detailsAnswer,
  );
  const words = plain(said.map((m) => m.text).join('\n'));
  const taken = new Set<string>();
  return {
    suggestions: answer.suggestions.flatMap(({ field, value, quote }): c.DetailSuggestion[] => {
      // Only what the customer really wrote, for a field that is really empty, and once.
      if (!plain(quote) || !words.includes(plain(quote)) || taken.has(field)) return [];
      const known = fixed.find(([key]) => key === field);
      const definition = custom.find((f) => `cf_${f.key}` === field);
      let result: c.DetailSuggestion | null = null;
      if (known) {
        const raw = field === 'dealValue' ? Number(value) : value.trim();
        const parsed = c.updateLeadInput.safeParse({ [field]: raw });
        if (raw !== '' && parsed.success) result = { field, isCustom: false, label: known[1], value: raw, quote };
      } else if (definition) {
        const checked = check(definition, value);
        if (typeof checked !== 'string' && checked.value !== null)
          result = { field: definition.key, isCustom: true, label: definition.label, value: checked.value, quote };
      }
      if (result) taken.add(field);
      return result ? [result] : [];
    }),
  };
}

// ───────────── Daily briefing ─────────────

export async function getBriefing(ctx: Ctx, isRefresh: boolean): Promise<c.Briefing> {
  const userId = requireUser(ctx);
  // The kept one costs nothing, so it is shown whatever the limit says.
  requirePermission(ctx.actor, 'ai.use');
  const { text: context, timezone } = await contextText(ctx);
  const today = dayIn(new Date(), timezone);
  const key = `ai:briefing:${userId}:${today}`;
  const sealedFor = `ai-briefing:${userId}`;
  const kept = isRefresh ? null : await ctx.cache?.get(key).catch(() => null);
  if (kept) return ctx.secrets.open<c.Briefing>(kept, sealedFor);
  await requireAi(ctx, 'briefing');

  const open = (await getLookups(ctx)).leadStages.filter((s) => s.category === 'OPEN' || s.category === 'QUALIFIED');
  const dealStages = (await getLookups(ctx)).dealStages.filter((s) => s.category === 'OPEN');
  const mine = { field: 'ownerId', operator: 'equals' as const, value: userId };
  const inOneOf = (ids: string[]) => ({
    match: 'any' as const,
    conditions: ids.map((value) => ({ field: 'stageId', operator: 'equals' as const, value })),
  });
  const page = { page: 1, pageSize: 10 };
  const tomorrow = iso(startOfDay(addDays(today, 1), timezone));
  const leads = (sort: string, ...conditions: c.FilterRule[]) =>
    listLeads(ctx, {
      ...page,
      sort,
      filter: { match: 'all', conditions: [mine, inOneOf(open.map((s) => s.id)), ...conditions] },
    });
  const [followUps, hot, closing, tasks, chats] = await Promise.all([
    leads('followUpAt', { field: 'followUpAt', operator: 'less_than', value: tomorrow }),
    leads(
      '-enquiredAt',
      { field: 'aiLabel', operator: 'equals', value: 'HOT' },
      { field: 'enquiredAt', operator: 'greater_than', value: iso(startOfDay(addDays(today, -7), timezone)) },
    ),
    listDeals(ctx, {
      ...page,
      sort: 'expectedCloseDate',
      filter: {
        match: 'all',
        conditions: [
          mine,
          inOneOf(dealStages.map((s) => s.id)),
          { field: 'expectedCloseDate', operator: 'less_than', value: addDays(today, 8) },
        ],
      },
    }),
    listTasks(ctx, { scope: 'mine', page: 1, pageSize: 50 }),
    listConversations(ctx),
  ]);
  const due = tasks.data.filter(
    (t) => t.dueAt && t.dueAt < tomorrow && t.status !== 'DONE' && t.status !== 'CANCELLED',
  );
  const waiting = chats.filter((x) => x.unanswered);
  const facts = {
    followUpsDue: { total: followUps.total, leads: followUps.data.map(leadRow) },
    tasksDue: { total: due.length, tasks: due.slice(0, 10).map(taskRow) },
    hotNewLeads: { total: hot.total, leads: hot.data.map(leadRow) },
    dealsClosingWithin7Days: { total: closing.total, deals: closing.data.map(dealRow) },
    waitingForAReplyOnWhatsApp: {
      total: waiting.length,
      leads: waiting.slice(0, 10).map((x) => ({ ...x.lead, since: x.last.sentAt })),
    },
  };
  const text = await askForText(ctx, {
    feature: 'briefing',
    system: BRIEFING,
    effort: 'medium',
    messages: ask(context, block('crm_data', factsText(facts, timezone, 24_000))),
  });
  const made: c.Briefing = { text: knownLinks(text, facts), madeAt: iso(new Date()) };
  await ctx.cache?.set(key, ctx.secrets.seal(made, sealedFor), 'EX', 26 * 3600).catch(() => undefined);
  return made;
}

// ───────────── Automations in plain words ─────────────

/** Filled in for the editor. It is not saved, and it is always switched off. */
export async function describeAutomation(
  ctx: Ctx,
  description: string,
): Promise<z.input<typeof c.describedAutomation>> {
  assertManage(ctx);
  requirePermission(ctx.actor, 'records.write');
  await requireAi(ctx, 'automation');
  const all = await getLookups(ctx);
  const { timezone } = await settingsOf(ctx.db);
  const named = (rows: { id: string; name: string }[]) => rows.slice(0, 200).map(({ id, name }) => ({ id, name }));
  const { $schema: _version, ...schema } = z.toJSONSchema(c.describedAutomation, { io: 'input' });
  const options = {
    schema,
    triggers: c.TRIGGERS,
    schedule: `For the trigger "schedule" only: five cron fields in the time zone ${timezone}, at most every 15 minutes. It then runs for every lead that matches the conditions.`,
    conditionFields: c.LEAD_FIELDS.map(({ key, label, type, choices }) => ({
      key,
      label,
      type,
      ...(choices ? { choices: Object.keys(choices) } : {}),
    })),
    conditionValues: 'A select field takes an ID from the lists here. A date is YYYY-MM-DD.',
    people: named(all.users),
    leadStages: named(all.leadStages),
    sources: named(all.sources),
    campaigns: named(all.campaigns),
    tags: named(all.tags),
    placeholdersInTexts: Object.keys(FILL).map((key) => `{{${key}}}`),
    followUpAtInUpdateField: 'The number of days from the moment it runs',
    sendEmail: 'Goes to the lead from the mailbox of the person the lead is assigned to',
    roundRobin: 'assign_lead with mode round_robin gives the leads to the people in turn',
  };
  const result = await askForData(
    ctx,
    {
      feature: 'automation',
      system: AUTOMATION,
      effort: 'high',
      messages: ask(
        block('options', factsText(options, timezone, 60_000)),
        block('description', description.replace(/[<>]/g, ' ')),
      ),
    },
    c.describedAutomation,
    // The same check as when it is saved, so the editor never opens with something that cannot work.
    async ({ automation }) => {
      if (automation) await checkAutomation(ctx, automation);
    },
  );
  if (!result.automation && !result.questions.length && !result.notPossible.length) throw failWith(ctx, 'EMPTY');
  return { ...result, automation: result.automation && { ...result.automation, isEnabled: false } };
}
