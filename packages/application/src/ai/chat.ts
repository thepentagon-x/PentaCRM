/** Ask PentaCRM: questions about the records, answered with the tools. */
import type Anthropic from '@anthropic-ai/sdk';
import type * as c from '@pentacrm/contracts';
import { conflict } from '@pentacrm/domain';
import type { z } from 'zod';
import { requireUser, type Ctx } from '../context';
import { failWith, requireAi, streamClaude, textOf } from './claude';
import { CHAT } from './prompts';
import { TOOLS, TOOL_LIST, contextText, runTool, type Turn } from './tools';

/** Rounds of lookups for one question. After that the answer has to come. */
const MAX_ROUNDS = 8;
/** About 80,000 tokens. Above 100,000 every request costs five times as much. */
const MAX_CHARACTERS = 240_000;
/** A chat is forgotten an hour after the last question. */
const KEPT_SECONDS = 3600;

type History = Anthropic.MessageParam[];
const contextOf = (ctx: Ctx, chatId: string) => `ai-chat:${requireUser(ctx)}:${chatId}`;

async function load(ctx: Ctx, chatId: string): Promise<History> {
  const kept = await ctx.cache?.get(`ai:chat:${chatId}`).catch(() => null);
  // Sealed for one person, so nobody else's chat can be opened with a known ID.
  try {
    if (kept) return ctx.secrets.open<History>(kept, contextOf(ctx, chatId));
  } catch {
    // Treated as missing.
  }
  throw conflict('This chat has ended. Start a new one.');
}

/** Everything until the first event is a normal refusal: no permission, no key, limit reached, chat ended. */
export async function* askChat(
  ctx: Ctx,
  input: z.output<typeof c.chatInput>,
  signal?: AbortSignal,
): AsyncGenerator<c.ChatEvent> {
  await requireAi(ctx, 'chat');
  const chatId = input.chatId ?? crypto.randomUUID();
  const history = input.chatId ? await load(ctx, input.chatId) : [];
  const { text, timezone } = await contextText(ctx, input.page);
  // Only ever added to: Claude's own blocks have to come back unchanged, and the cache depends on it.
  history.push({
    role: 'user',
    content: [
      { type: 'text', text },
      { type: 'text', text: input.question },
    ],
  });
  yield { type: 'start', chatId };

  const turn: Turn = { timezone, proposals: [] };
  for (let round = 1; ; round++) {
    const size = JSON.stringify(history).length;
    if (round === 1 && size > MAX_CHARACTERS) throw failWith(ctx, 'TOO_LONG');
    const answer = streamClaude(ctx, {
      feature: 'chat',
      system: CHAT,
      tools: TOOL_LIST,
      messages: history,
      effort: 'high',
      mustAnswer: round > MAX_ROUNDS || size > MAX_CHARACTERS,
      signal,
    });
    let message: Anthropic.Message;
    try {
      for (;;) {
        const next = await answer.next();
        if (next.done) {
          message = next.value;
          break;
        }
        yield next.value === null ? { type: 'reset' } : { type: 'text', text: next.value };
      }
    } finally {
      // Whoever leaves in the middle also ends the request to Claude.
      await answer.return(undefined as never);
    }
    history.push({ role: 'assistant', content: message.content });
    if (message.stop_reason !== 'tool_use') {
      const written = textOf(message);
      if (!written) throw failWith(ctx, 'EMPTY');
      const sealed = ctx.secrets.seal(history, contextOf(ctx, chatId));
      // Without Redis the answer still counts. Only the next question starts from nothing.
      await ctx.cache?.set(`ai:chat:${chatId}`, sealed, 'EX', KEPT_SECONDS).catch(() => undefined);
      yield {
        type: 'answer',
        text: knownLinks(
          written,
          history.filter((m) => m.role === 'user'),
        ),
        proposals: turn.proposals,
      };
      return;
    }
    // What was written before a lookup is not the answer.
    yield { type: 'reset' };
    const calls = message.content.filter((b) => b.type === 'tool_use');
    const results: Anthropic.ToolResultBlockParam[] = [];
    // One after another: they take milliseconds beside the answer, and proposals stay in their order.
    for (const call of calls) {
      yield { type: 'step', label: TOOLS[call.name]?.label ?? 'Working' };
      const { content, isError } = await runTool(ctx, turn, call.name, call.input);
      results.push({ type: 'tool_result', tool_use_id: call.id, content, ...(isError ? { is_error: true } : {}) });
    }
    history.push({ role: 'user', content: results });
  }
}

const LINK = /\[\[(lead|deal|contact|organization|task):([^|\]]*)\|([^\]]*)\]\]/g;
/** Keeps links to records that a lookup returned. Of any other link only the name stays. */
export function knownLinks(text: string, sources: unknown): string {
  const seen = JSON.stringify(sources);
  return text.replace(LINK, (link, _type, id: string, name: string) =>
    /^[0-9a-f-]{36}$/.test(id) && seen.includes(id) ? link : name,
  );
}
