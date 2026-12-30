/** The only way to Claude: checks that the AI may be used, counts what it costs, and turns failures into plain words. */
import Anthropic from '@anthropic-ai/sdk';
import type { AiFeature } from '@pentacrm/contracts';
import {
  DomainError,
  SYSTEM_ACTOR,
  aiCost,
  aiLimitState,
  can,
  requirePermission,
  resolveRange,
} from '@pentacrm/domain';
import type { z } from 'zod';
import { notify, settingsOf, type Ctx } from '../context';
import { aiError, alertFor, isAccountProblem, problemIn, problemOf, type AiProblem } from './problems';

const MODEL = 'claude-haiku-5-5';
/** The longest wait for one answer. */
const MAX_WAIT_MS = 120_000;

/** `fetch` is replaced in tests, so nothing ever reaches Anthropic from there. */
export const createClaude = (apiKey: string | undefined, fetch?: typeof globalThis.fetch): Anthropic | undefined =>
  apiKey
    ? new Anthropic({
        apiKey,
        authToken: null,
        timeout: 60_000,
        maxRetries: 1,
        logLevel: 'off',
        ...(fetch && { fetch }),
      })
    : undefined;

const isAdmin = (ctx: Ctx) => can(ctx.actor, 'settings.manage');
export const failWith = (ctx: Ctx, problem: AiProblem) => aiError(problem, isAdmin(ctx));

/** Since the first day of this month, in the time zone of the workspace. */
export async function monthOf(ctx: Ctx) {
  const settings = await settingsOf(ctx.db);
  const from = resolveRange({ range: 'this_month' }, new Date(), settings.timezone).from;
  const { _sum } = await ctx.db.aiUsage.aggregate({ where: { createdAt: { gte: from } }, _sum: { cost: true } });
  const spent = _sum.cost?.toNumber() ?? 0;
  return { settings, from, spent, state: aiLimitState(spent, settings.aiMonthlyLimit.toNumber()) };
}

/** Refuses before anything leaves the server. A check of the connection is allowed whatever the settings are. */
export async function requireAi(ctx: Ctx, feature: AiFeature): Promise<Anthropic> {
  requirePermission(ctx.actor, feature === 'check' ? 'settings.manage' : 'ai.use');
  if (!ctx.claude) throw failWith(ctx, 'NOT_SET_UP');
  if (feature === 'check') return ctx.claude;
  // ponytail: requests that run at the same moment can go over the limit by their own cost, which is cents.
  const { settings, state } = await monthOf(ctx);
  if (!settings.aiEnabled) throw failWith(ctx, 'OFF');
  if (state === 'REACHED') throw failWith(ctx, 'LIMIT');
  return ctx.claude;
}

/** Rings the bell of everyone who can do something about it, once for each `key`. */
async function tellAdmins(ctx: Ctx, key: string, title: string, body: string): Promise<void> {
  const admins = await ctx.db.user.findMany({
    where: { status: 'ACTIVE', role: { permissions: { has: 'settings.manage' } } },
    select: { id: true },
  });
  await notify(
    ctx.db,
    { ...ctx, actor: SYSTEM_ACTOR },
    admins.map((a) => a.id),
    { type: 'ai.problem', title, body, link: '/settings/ai', dedupeKey: `ai:${key}` },
  );
}

async function rememberProblem(ctx: Ctx, problem: AiProblem): Promise<void> {
  if (!isAccountProblem(problem)) return;
  const now = new Date();
  await ctx.db.workspace.updateMany({ data: { aiProblem: problem, aiProblemAt: now } });
  const { title, message } = alertFor(problem, true);
  await tellAdmins(ctx, `${problem}:${now.toISOString().slice(0, 10)}`, title, message);
}

async function countUsage(ctx: Ctx, feature: AiFeature, usage: Anthropic.Usage, hasAnswered: boolean): Promise<void> {
  const tokens = {
    input: usage.input_tokens,
    output: usage.output_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
  await ctx.db.aiUsage.create({
    data: {
      userId: ctx.actor.userId,
      feature,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      cacheReadTokens: tokens.cacheRead,
      cacheWriteTokens: tokens.cacheWrite,
      cost: aiCost(tokens),
    },
  });
  if (hasAnswered)
    await ctx.db.workspace.updateMany({
      where: { aiProblem: { not: null } },
      data: { aiProblem: null, aiProblemAt: null },
    });
  const { from, state, settings } = await monthOf(ctx);
  if (state === 'OK') return;
  const { title, message } = alertFor('LIMIT', true);
  // A new limit or a new month is worth a new notice.
  const key = `limit:${from.toISOString().slice(0, 10)}:${settings.aiMonthlyLimit.toString()}:${state}`;
  if (state === 'REACHED') await tellAdmins(ctx, key, title, message);
  else await tellAdmins(ctx, key, NEAR_LIMIT.title, NEAR_LIMIT.message);
}
export const NEAR_LIMIT = {
  title: 'More than 80% of the monthly AI limit is used',
  message: 'The AI stops when the limit is reached. You can raise it in Settings, AI assistant.',
};

/** A question that is always fine. If Claude refuses even this, the account is the problem and not the question. */
async function ping(claude: Anthropic): Promise<Anthropic.Usage> {
  const { usage } = await claude.messages.create({
    model: MODEL,
    max_tokens: 16,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Answer with OK.' }],
  });
  return usage;
}
/** What Claude says about our account. Null when all is well. */
async function accountProblem(ctx: Ctx, claude: Anthropic): Promise<AiProblem | null> {
  try {
    await countUsage(ctx, 'check', await ping(claude), true);
    return null;
  } catch (error) {
    if (!(error instanceof Anthropic.AnthropicError)) throw error;
    const problem = problemOf(error);
    return problem === 'REJECTED' ? 'CREDIT' : problem;
  }
}

/** For the button on the settings page. */
export async function checkClaude(ctx: Ctx): Promise<void> {
  const problem = await accountProblem(ctx, await requireAi(ctx, 'check'));
  if (!problem) return;
  await rememberProblem(ctx, problem);
  throw failWith(ctx, problem);
}

export interface Question {
  feature: AiFeature;
  system: string;
  messages: Anthropic.MessageParam[];
  effort: 'low' | 'medium' | 'high';
  tools?: Anthropic.Tool[];
  /** No more tools: the answer has to come now. */
  mustAnswer?: boolean;
  format?: Anthropic.JSONOutputFormat;
  signal?: AbortSignal;
}

/** Gives the text while it is written, and null when it starts over. Returns the whole answer. */
export async function* streamClaude(ctx: Ctx, q: Question): AsyncGenerator<string | null, Anthropic.Message> {
  const claude = await requireAi(ctx, q.feature);
  const timeout = AbortSignal.timeout(MAX_WAIT_MS);
  for (let attempt = 1; ; attempt++) {
    const stream = claude.messages.stream(
      {
        model: MODEL,
        // Thinking counts as well.
        max_tokens: 16_000,
        // The rules and tools are the same for everyone, so they are cached together. So is the chat so far.
        system: [{ type: 'text', text: q.system, cache_control: { type: 'ephemeral' } }],
        ...(q.tools ? { tools: q.tools, cache_control: { type: 'ephemeral' } } : {}),
        ...(q.mustAnswer ? { tool_choice: { type: 'none' } } : {}),
        thinking: { type: 'adaptive' },
        output_config: { effort: q.effort, ...(q.format ? { format: q.format } : {}) },
        messages: q.messages,
      },
      { signal: q.signal ? AbortSignal.any([q.signal, timeout]) : timeout },
    );
    let isCounted = false;
    // Kept here, because the library forgets it when a request ends early.
    let started: Anthropic.Usage | undefined;
    let written = 0;
    const count = async (usage: Anthropic.Usage, hasAnswered: boolean) => {
      isCounted = true;
      await countUsage(ctx, q.feature, usage, hasAnswered);
    };
    try {
      for await (const event of stream) {
        if (event.type === 'message_start') started = event.message.usage;
        if (event.type !== 'content_block_delta') continue;
        if (event.delta.type === 'input_json_delta') written += event.delta.partial_json.length;
        if (event.delta.type !== 'text_delta') continue;
        written += event.delta.text.length;
        yield event.delta.text;
      }
      const message = await stream.finalMessage();
      await count(message.usage, true);
      return usable(ctx, message);
    } catch (error) {
      if (!(error instanceof Anthropic.AnthropicError)) throw error;
      if (q.signal?.aborted) throw error;
      if (timeout.aborted) throw failWith(ctx, 'TIMEOUT');
      // Not an answer from the API but a broken connection, or tool input that is not JSON. Once more.
      if (!(error instanceof Anthropic.APIError) && attempt < 2) {
        yield null;
        continue;
      }
      const found = problemOf(error);
      const problem = found === 'REJECTED' ? ((await accountProblem(ctx, claude)) ?? 'FAILED') : found;
      await rememberProblem(ctx, problem);
      throw failWith(ctx, problem);
    } finally {
      // What was read and written is paid for, also when the person left or the connection broke.
      stream.abort();
      // Claude says only at the end how much it wrote. Until then it is estimated on the high side, with room for the
      // thinking we do not see, so that leaving early is no way around the monthly limit.
      if (started && !isCounted) await count({ ...started, output_tokens: 2000 + Math.ceil(written / 2) }, false);
    }
  }
}

function usable(ctx: Ctx, message: Anthropic.Message): Anthropic.Message {
  switch (message.stop_reason) {
    case 'end_turn':
    case 'tool_use':
      return message;
    case 'refusal':
      throw failWith(ctx, 'DECLINED');
    case 'max_tokens':
      throw failWith(ctx, 'CUT_OFF');
    case 'model_context_window_exceeded':
      throw failWith(ctx, 'TOO_LONG');
    default:
      throw failWith(ctx, 'UNREADABLE');
  }
}

export const textOf = (message: Anthropic.Message): string =>
  message.content
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('')
    .trim();

export async function askClaude(ctx: Ctx, q: Question): Promise<Anthropic.Message> {
  const stream = streamClaude(ctx, q);
  for (;;) {
    const next = await stream.next();
    if (next.done) return next.value;
  }
}
export async function askForText(ctx: Ctx, q: Question): Promise<string> {
  const text = textOf(await askClaude(ctx, q));
  if (!text) throw failWith(ctx, 'EMPTY');
  return text;
}

/**
 * An answer as data. It is checked here whatever Claude promises, and Claude gets one chance to correct it. `verify`
 * throws a DomainError when the data has the right shape but cannot be used.
 */
export async function askForData<S extends z.ZodType>(
  ctx: Ctx,
  q: Question,
  schema: S,
  verify: (data: z.output<S>) => Promise<void> | void = () => undefined,
): Promise<z.output<S>> {
  const messages = [...q.messages];
  for (let attempt = 1; ; attempt++) {
    let problem = 'The answer was not valid JSON.';
    try {
      const message = await askClaude(ctx, { ...q, messages });
      messages.push({ role: 'assistant', content: message.content });
      const text = textOf(message);
      const parsed = schema.safeParse(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)));
      if (parsed.success) {
        await verify(parsed.data);
        return parsed.data;
      }
      problem = parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
    } catch (error) {
      const found = problemIn(error);
      if (error instanceof DomainError && !found) problem = error.message;
      else if (!(error instanceof SyntaxError) && found !== 'UNREADABLE') throw error;
    }
    if (attempt === 2) throw failWith(ctx, 'UNREADABLE');
    // After an answer that did not arrive, the same question is asked again as it was.
    if (messages.at(-1)?.role === 'assistant')
      messages.push({
        role: 'user',
        content: `This cannot be used: ${problem} Answer again with the corrected JSON only.`,
      });
  }
}
