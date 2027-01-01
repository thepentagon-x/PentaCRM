/**
 * What Claude may do. Every tool calls the service behind the page, as the person who asks, so the same rules decide
 * what can be read. The propose_ tools change nothing: they return a proposal for the person to confirm.
 *
 * There is on purpose no tool to send, delete, merge, export, set consent, or change people, roles and settings.
 */
import type Anthropic from '@anthropic-ai/sdk';
import * as c from '@pentacrm/contracts';
import { DomainError, dayIn, instantOf, invalid, localTime, requirePermission, startOfDay } from '@pentacrm/domain';
import { z } from 'zod';
import { settingsOf, type Ctx } from '../context';
import { check } from '../custom-fields';
import { getDeal, listDeals } from '../deals';
import { getDashboard, getReport } from '../insights';
import { getLead, listLeads } from '../leads';
import { listTasks } from '../tasks';
import { getLookups, search } from '../workspace';
import { conversation, dealRow, factsText, leadRow, parentOf, recordFacts, taskRow, timelineFacts } from './data';
import { seal, type Change } from './proposals';

/** What one question has led to so far. */
export interface Turn {
  timezone: string;
  proposals: c.AiProposal[];
}
interface Tool<S extends z.ZodType = z.ZodType> {
  /** Shown while it runs. */
  label: string;
  description: string;
  input: S;
  run: (ctx: Ctx, input: z.output<S>, turn: Turn) => Promise<unknown>;
}
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool;

const keys = (fields: c.FieldInfo[]) => fields.map((f) => f.key) as [string, ...string[]];
const conditions = (fields: c.FieldInfo[]) =>
  z
    .array(
      z.object({
        field: z.enum(keys(fields)),
        operator: c.filterOperator,
        value: z.union([z.string().max(200), z.number()]).optional(),
      }),
    )
    .max(10)
    .default([])
    .describe(
      'All must hold unless match is "any". Fields that end in Id take the ID from get_options. Dates are YYYY-MM-DD: greater_than means on that day or later, less_than means before that day, equals means on that day. is_empty and is_not_empty take no value.',
    );
const listInput = (fields: c.FieldInfo[], sorts: string) =>
  z.object({
    search: z.string().max(200).optional().describe('Text in the name, company, email or phone'),
    match: z.enum(['all', 'any']).default('all'),
    conditions: conditions(fields),
    sort: z.string().max(40).optional().describe(`One of ${sorts}. Put "-" in front for highest or newest first.`),
    archived: z.boolean().default(false).describe('Only archived records'),
    limit: z.number().int().min(1).max(25).default(10),
    page: z.number().int().min(1).max(1000).default(1),
  });

/** A day in the time zone of the company, for the fields that hold a time. */
function filterOf(
  input: { match: 'all' | 'any'; conditions: { field: string; operator: c.FilterOperator; value?: string | number }[] },
  timezone: string,
): c.FilterGroup {
  return {
    match: input.match,
    conditions: input.conditions.map((rule) =>
      /At$/.test(rule.field) && typeof rule.value === 'string'
        ? { ...rule, value: dayToInstant(rule.value, timezone) }
        : rule,
    ),
  };
}
function dayToInstant(value: string, timezone: string): string {
  const day = c.day.safeParse(value.slice(0, 10));
  if (!day.success) throw invalid('Write the date as YYYY-MM-DD');
  return startOfDay(day.data, timezone).toISOString();
}
/** The reader's own mistakes in a request, in words Claude can act on. */
function checked<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw invalid(`${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'not valid'}`);
}

const recordOf = <T extends c.AiRecord['type']>(types: [T, ...T[]]) =>
  z.object({ type: z.enum(types), id: c.id.describe('The ID from a result') });
const period = z.object({
  range: c.rangePreset.default('this_month').describe('For any other period use custom with from and to'),
  from: c.day.optional(),
  to: c.day.optional().describe('The last day, included'),
  personId: c.id.optional().describe('Only the leads of this person'),
});
const rangeOf = ({ personId, range, from, to }: z.output<typeof period>) =>
  checked(c.rangeQuery, { range, from, to, ownerId: personId });

const LOCAL = 'YYYY-MM-DDTHH:mm on the clock of the company';
const localInstant = (value: string, timezone: string): string => {
  const local = /^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T09:00` : value.slice(0, 16).replace(' ', 'T');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local) || Number.isNaN(Date.parse(`${local}:00Z`)))
    throw invalid(`Write the time as ${LOCAL}`);
  return instantOf(local, timezone).toISOString();
};
const clock = (instant: string | null | undefined, timezone: string) =>
  instant ? localTime(new Date(instant), timezone).replace('T', ' ') : 'none';

/** Fields a person may change by asking. Consent, tracking values and the stage are not among them. */
const CHANGEABLE = {
  lead: {
    fullName: 'Name',
    email: 'Email',
    phone: 'Phone',
    company: 'Company',
    jobTitle: 'Job title',
    description: 'Description',
    sourceId: 'Source',
    dealValue: 'Deal value',
    expectedCloseDate: 'Expected close',
    followUpAt: 'Follow-up',
  },
  deal: {
    name: 'Name',
    value: 'Value',
    probability: 'Probability (%)',
    expectedCloseDate: 'Expected close',
    description: 'Description',
  },
} as const;
const leadOrDeal = recordOf(['lead', 'deal']);

const read = (ctx: Ctx, record: z.output<typeof leadOrDeal>) =>
  record.type === 'lead' ? getLead(ctx, record.id) : getDeal(ctx, record.id);
const titleOf = (record: c.Lead | c.Deal) => ('fullName' in record ? record.fullName : record.name);

function propose(ctx: Ctx, turn: Turn, change: Change, shown: Omit<c.AiProposal, 'token'>) {
  if (turn.proposals.length >= 5)
    throw invalid('At most five changes at a time. Ask the person to confirm these first.');
  turn.proposals.push({ token: seal(ctx, change), ...shown });
  return { status: 'Shown to the person. Nothing has changed yet. They have 10 minutes to confirm it.' };
}

export const TOOLS: Record<string, Tool> = {
  search_records: tool({
    label: 'Searching',
    description:
      'Find leads, deals, contacts, organizations and tasks by name, company, email, phone or title. Use this first when the person names somebody or something. Returns up to six of each kind, without details.',
    input: z.object({ text: z.string().trim().min(2).max(100).describe('A name or part of it, not a sentence') }),
    run: async (ctx, { text }) => ({ results: await search(ctx, text) }),
  }),
  list_leads: tool({
    label: 'Looking through the leads',
    description:
      'List leads that match conditions, and count them: `total` is the exact number of all matches, not only of the rows shown. aiLabel is HOT, NORMAL, LOW or SPAM.',
    input: listInput(
      c.LEAD_FIELDS,
      'createdAt, updatedAt, enquiredAt, fullName, company, dealValue, followUpAt, expectedCloseDate',
    ),
    run: async (ctx, input, { timezone }) => {
      const query = checked(c.leadListQuery.omit({ filter: true, archived: true }), {
        search: input.search,
        page: input.page,
        pageSize: input.limit,
        ...(input.sort ? { sort: input.sort } : {}),
      });
      const { total, data } = await listLeads(ctx, {
        ...query,
        archived: input.archived,
        filter: filterOf(input, timezone),
      });
      return { total, shown: data.length, leads: data.map(leadRow) };
    },
  }),
  list_deals: tool({
    label: 'Looking through the deals',
    description:
      'List deals that match conditions, and count them: `total` is the exact number of all matches, not only of the rows shown.',
    input: listInput(c.DEAL_FIELDS, 'createdAt, updatedAt, name, value, expectedCloseDate, probability'),
    run: async (ctx, input, { timezone }) => {
      const query = checked(c.dealListQuery.omit({ filter: true, archived: true }), {
        search: input.search,
        page: input.page,
        pageSize: input.limit,
        ...(input.sort ? { sort: input.sort } : {}),
      });
      const { total, data } = await listDeals(ctx, {
        ...query,
        archived: input.archived,
        filter: filterOf(input, timezone),
      });
      return { total, shown: data.length, deals: data.map(dealRow) };
    },
  }),
  list_tasks: tool({
    label: 'Looking through the tasks',
    description:
      'List tasks and count them: `total` is the exact number. scope "mine" is the person who asks, "team" is everyone, "overdue" is every open task past its date.',
    input: z.object({
      scope: z.enum(['mine', 'team', 'overdue']).default('mine'),
      status: c.taskStatus.optional(),
      priority: c.priority.optional(),
      assigneeId: c.id.optional(),
      leadId: c.id.optional(),
      dealId: c.id.optional(),
      search: z.string().max(200).optional(),
      page: z.number().int().min(1).max(1000).default(1),
    }),
    run: async (ctx, input) => {
      const { total, data } = await listTasks(ctx, { ...input, pageSize: 20 });
      return { total, shown: data.length, tasks: data.map(taskRow) };
    },
  }),
  get_record: tool({
    label: 'Reading a record',
    description: 'All details of one lead, deal, contact, organization or task, including linked records.',
    input: recordOf(['lead', 'deal', 'contact', 'organization', 'task']),
    run: (ctx, input) => recordFacts(ctx, input),
  }),
  get_timeline: tool({
    label: 'Reading the history',
    description:
      'What happened on a lead, deal, contact or organization: events newest first, notes and tasks. Use it for "what happened with" and "when did we last".',
    input: recordOf(['lead', 'deal', 'contact', 'organization']),
    run: (ctx, input) => timelineFacts(ctx, input),
  }),
  get_conversation: tool({
    label: 'Reading the messages',
    description:
      'The latest emails and WhatsApp messages with the customer of a lead, deal or contact, oldest first. Use it only when the question is about what was written.',
    input: recordOf(['lead', 'deal', 'contact']),
    run: async (ctx, input) => {
      const messages = await conversation(ctx, parentOf(input));
      return messages
        ? { messages }
        : { unavailable: 'An admin has turned off reading emails and messages for the AI.' };
    },
  }),
  get_report: tool({
    label: 'Opening a report',
    description: `One report for a period, with one row for each source, campaign, stage, person and so on. Reports: ${Object.entries(
      c.REPORTS,
    )
      .map(([key, title]) => `${key} (${title})`)
      .join(', ')}. Percentages are given as shares: 0.25 is 25%.`,
    input: period.extend({ report: c.reportKey }),
    run: (ctx, { report, ...input }) => getReport(ctx, report, rangeOf(input)),
  }),
  get_dashboard: tool({
    label: 'Opening the dashboard',
    description:
      'The main totals for a period: new, contacted, qualified, won and lost leads, meetings, open deals, pipeline value, won revenue, rates, follow-ups due, and the same length of time before for comparison.',
    input: period,
    run: async (ctx, input) => {
      const { trend: _days, sources, campaigns, ...rest } = await getDashboard(ctx, rangeOf(input));
      return { ...rest, sources: sources.slice(0, 5), campaigns: campaigns.slice(0, 5) };
    },
  }),
  get_options: tool({
    label: 'Checking the options',
    description:
      'IDs and names of people, stages, sources, campaigns, tags, and the custom fields with their keys. Ask only for the kinds you need.',
    input: z.object({
      kinds: z
        .array(z.enum(['users', 'leadStages', 'dealStages', 'sources', 'campaigns', 'tags', 'customFields']))
        .min(1),
    }),
    run: async (ctx, { kinds }) => {
      const all = await getLookups(ctx);
      const named = (rows: { id: string; name: string }[]) => rows.slice(0, 150).map(({ id, name }) => ({ id, name }));
      const stages = (rows: c.StageSummary[]) => rows.map(({ id, name, category }) => ({ id, name, category }));
      const options = {
        users: () => named(all.users),
        leadStages: () => stages(all.leadStages),
        dealStages: () => stages(all.dealStages),
        sources: () => named(all.sources),
        campaigns: () => named(all.campaigns),
        tags: () => named(all.tags),
        customFields: () =>
          all.customFields.map(({ recordType, key, label, type, options }) => ({
            recordType,
            key,
            label,
            type,
            options,
          })),
      };
      return Object.fromEntries(kinds.map((kind) => [kind, options[kind]()]));
    },
  }),

  propose_task: tool({
    label: 'Preparing a task',
    description:
      'Prepare a new task for the person to confirm. Without assigneeId it is for the person who asks. Give the lead or deal it is about, if any.',
    input: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(2000).optional(),
      dueAt: z.string().max(40).optional().describe(LOCAL),
      priority: c.priority.default('MEDIUM'),
      assigneeId: c.id.optional(),
      leadId: c.id.optional(),
      dealId: c.id.optional(),
    }),
    run: async (ctx, input, turn) => {
      requirePermission(ctx.actor, 'records.write');
      const about = input.leadId
        ? await getLead(ctx, input.leadId)
        : input.dealId
          ? await getDeal(ctx, input.dealId)
          : null;
      const assignee = input.assigneeId
        ? (await getLookups(ctx)).users.find((u) => u.id === input.assigneeId)
        : { id: ctx.actor.userId, name: ctx.actor.name };
      if (!assignee) throw invalid('This person was not found. Use get_options.');
      const dueAt = input.dueAt ? localInstant(input.dueAt, turn.timezone) : null;
      const task = checked(c.createTaskInput, { ...input, dueAt, assigneeId: assignee.id });
      return propose(
        ctx,
        turn,
        { kind: 'task', input: task },
        {
          title: 'Add a task',
          lines: [
            { label: 'Task', to: task.title },
            ...(about ? [{ label: 'About', to: titleOf(about) }] : []),
            { label: 'Due', to: clock(dueAt, turn.timezone) },
            { label: 'For', to: assignee.name },
            ...(task.priority === 'MEDIUM'
              ? []
              : [{ label: 'Priority', to: task.priority === 'HIGH' ? 'High' : 'Low' }]),
            ...(task.description ? [{ label: 'Description', to: task.description }] : []),
          ],
        },
      );
    },
  }),
  propose_note: tool({
    label: 'Preparing a note',
    description: 'Prepare a note on a lead or deal for the person to confirm. Write what the person said, not more.',
    input: leadOrDeal.extend({ body: z.string().trim().min(1).max(5000), isPrivate: z.boolean().default(false) }),
    run: async (ctx, input, turn) => {
      requirePermission(ctx.actor, 'records.write');
      const record = await read(ctx, input);
      const note = checked(c.noteInput, { ...parentOf(input), body: input.body, isPrivate: input.isPrivate });
      return propose(
        ctx,
        turn,
        { kind: 'note', input: note },
        {
          title: `Add a note to ${titleOf(record)}`,
          lines: [
            { label: 'Note', to: note.body },
            ...(note.isPrivate ? [{ label: 'Visible to', to: 'Only you' }] : []),
          ],
        },
      );
    },
  }),
  propose_change: tool({
    label: 'Preparing a change',
    description: `Prepare new values for fields of one lead or deal, for the person to confirm. Lead fields: ${Object.keys(
      CHANGEABLE.lead,
    ).join(', ')}. Deal fields: ${Object.keys(CHANGEABLE.deal).join(
      ', ',
    )}. A custom field is named by its key from get_options. followUpAt is ${LOCAL}, other dates are YYYY-MM-DD. null empties a field.`,
    input: leadOrDeal.extend({
      changes: z
        .array(
          z.object({
            field: z.string().max(80),
            value: z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]),
          }),
        )
        .min(1)
        .max(10),
    }),
    run: async (ctx, input, turn) => {
      requirePermission(ctx.actor, 'records.write');
      const record = await read(ctx, input);
      const lookups = await getLookups(ctx);
      const known: Record<string, string> = CHANGEABLE[input.type];
      const patch: Record<string, unknown> = { version: record.version };
      const customFields: Record<string, string | number | boolean | null> = {};
      const show = (field: string, value: unknown): string =>
        value === null || value === undefined || value === ''
          ? 'empty'
          : field === 'followUpAt'
            ? clock(String(value), turn.timezone)
            : field === 'sourceId'
              ? (lookups.sources.find((s) => s.id === value)?.name ?? 'unknown')
              : typeof value === 'boolean'
                ? value
                  ? 'Yes'
                  : 'No'
                : field === 'dealValue' || field === 'value'
                  ? `${String(value)} ${record.currency}`
                  : String(value);
      const lines = input.changes.map(({ field, value }) => {
        if (Object.hasOwn(known, field)) {
          const next = field === 'followUpAt' && value ? localInstant(String(value), turn.timezone) : value;
          if (field === 'sourceId' && next && !lookups.sources.some((s) => s.id === next))
            throw invalid('This source was not found. Use get_options.');
          patch[field] = next;
          const before =
            field === 'sourceId' && 'source' in record ? record.source?.id : record[field as keyof typeof record];
          return { label: known[field] ?? field, from: show(field, before), to: show(field, next) };
        }
        const definition = lookups.customFields.find(
          (f) => f.key === field && f.recordType.toLowerCase() === input.type,
        );
        if (!definition) throw invalid(`There is no field "${field}" that can be changed on a ${input.type}`);
        const result = check(definition, value);
        if (typeof result === 'string') throw invalid(`${definition.label}: ${result}`);
        customFields[field] = result.value;
        return {
          label: definition.label,
          from: show(field, record.customFields[field]),
          to: show(field, result.value),
        };
      });
      const all = { ...patch, ...(Object.keys(customFields).length > 0 ? { customFields } : {}) };
      const change: Change =
        input.type === 'lead'
          ? { kind: 'lead', id: input.id, input: checked(c.updateLeadInput, all) }
          : { kind: 'deal', id: input.id, input: checked(c.updateDealInput, all) };
      return propose(ctx, turn, change, { title: `Change ${titleOf(record)}`, lines });
    },
  }),
  propose_assign: tool({
    label: 'Preparing an assignment',
    description: 'Prepare to assign one lead or deal to a person, for the person who asks to confirm.',
    input: leadOrDeal.extend({ personId: c.id.nullable().describe('From get_options. null for nobody.') }),
    run: async (ctx, input, turn) => {
      requirePermission(ctx.actor, 'records.assign');
      const record = await read(ctx, input);
      const person = (await getLookups(ctx)).users.find((u) => u.id === input.personId);
      if (input.personId && !person) throw invalid('This person was not found. Use get_options.');
      const values = { ownerId: input.personId, version: record.version };
      return propose(
        ctx,
        turn,
        { kind: input.type, id: input.id, input: values },
        {
          title: `Assign ${titleOf(record)}`,
          lines: [{ label: 'Assigned to', from: record.owner?.name ?? 'nobody', to: person?.name ?? 'nobody' }],
        },
      );
    },
  }),
  propose_stage: tool({
    label: 'Preparing a stage change',
    description:
      'Prepare to move one lead or deal to another stage, for the person to confirm. A lost stage needs the reason in lostReason: ask for it if the person did not say it.',
    input: leadOrDeal.extend({
      stageId: c.id.describe('From get_options: a lead stage for a lead, a deal stage for a deal'),
      lostReason: z.string().max(300).optional(),
    }),
    run: async (ctx, input, turn) => {
      requirePermission(ctx.actor, 'records.write');
      const record = await read(ctx, input);
      const lookups = await getLookups(ctx);
      const stage = (input.type === 'lead' ? lookups.leadStages : lookups.dealStages).find(
        (s) => s.id === input.stageId,
      );
      if (!stage) throw invalid(`This ${input.type} stage was not found. Use get_options.`);
      if (stage.id === record.stage.id) throw invalid('It is already in this stage');
      if (stage.category === 'LOST' && !input.lostReason) throw invalid('Ask the person why it was lost');
      const move = checked(c.moveInput, {
        stageId: stage.id,
        version: record.version,
        ...(input.lostReason ? { lostReason: input.lostReason } : {}),
      });
      return propose(
        ctx,
        turn,
        { kind: 'move', type: input.type, id: input.id, input: move },
        {
          title: `Move ${titleOf(record)}`,
          lines: [
            { label: 'Stage', from: record.stage.name, to: stage.name },
            ...(input.lostReason ? [{ label: 'Reason', to: input.lostReason }] : []),
          ],
          ...(['QUALIFIED', 'NOT_QUALIFIED', 'WON'].includes(stage.category)
            ? { warning: 'This can report a conversion to Google Ads, which cannot be taken back here.' }
            : {}),
        },
      );
    },
  }),
};

/** The same for everyone and always in this order, so the cached part stays the same. */
export const TOOL_LIST: Anthropic.Tool[] = Object.entries(TOOLS).map(([name, t]) => {
  const { $schema: _version, ...schema } = z.toJSONSchema(t.input, { io: 'input' });
  return {
    name,
    description: t.description,
    input_schema: schema as Anthropic.Tool.InputSchema,
    eager_input_streaming: true,
  };
});

/** A refusal goes back to Claude, so it can ask or try another way. Anything unexpected stops the answer. */
export async function runTool(ctx: Ctx, turn: Turn, name: string, raw: unknown) {
  const found = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  try {
    if (!found) throw invalid('This tool does not exist');
    const result = await found.run(ctx, checked(found.input, raw), turn);
    return { content: factsText(result, turn.timezone), isError: false };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { content: error.message, isError: true };
  }
}

/** Follows the cached part of every question. */
export async function contextText(ctx: Ctx, page?: c.AiRecord): Promise<{ text: string; timezone: string }> {
  const { timezone, defaultCurrency } = await settingsOf(ctx.db);
  const role = await ctx.db.user.findUnique({
    where: { id: ctx.actor.userId ?? '' },
    select: { role: { select: { name: true } } },
  });
  const now = new Date();
  const weekday = new Intl.DateTimeFormat('en', { timeZone: timezone, weekday: 'long' }).format(now);
  const open = page ? `${page.type} ${page.id}` : 'none';
  return {
    timezone,
    text: `<context>\nDate and time: ${weekday} ${dayIn(now, timezone)} ${localTime(now, timezone).slice(11)} (${timezone}). Person: ${plain(ctx.actor.name)}, ${plain(role?.role.name ?? 'unknown role')}. Currency: ${defaultCurrency}. Open page: ${open}.\n</context>`,
  };
}
/** A name cannot close the block it stands in. */
const plain = (text: string) => text.replace(/[<>\n]/g, ' ');
