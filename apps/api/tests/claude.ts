/** A stand-in for Anthropic. It answers over the real wire format, so the official library is tested as well. */
export type Block = { text: string } | { tool: string; input: unknown };
export interface Reply {
  blocks?: Block[];
  stop?: string;
  /** Refuse with this status and kind of error instead. */
  error?: { status: number; type: string; code?: string };
  /** Break off after the blocks: with an error of this kind, or with a lost connection. */
  breaks?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}
export interface Sent {
  system: { text: string }[];
  // Tests look at many parts of the request.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any[];
  tools?: { name: string }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export const say = (text: string, more: Partial<Reply> = {}): Reply => ({ blocks: [{ text }], ...more });
export const use = (...calls: [string, unknown][]): Reply => ({
  blocks: calls.map(([tool, input]) => ({ tool, input })),
  stop: 'tool_use',
});
export const refuse = (status: number, type: string, code?: string): Reply => ({ error: { status, type, code } });

export function fakeClaude(answer?: (request: Sent) => Reply) {
  const sent: Sent[] = [];
  const replies: Reply[] = [];
  const fetch = (async (_url: unknown, init: { body: string }) => {
    const body = JSON.parse(init.body) as Sent;
    sent.push(body);
    const reply = answer?.(body) ?? replies.shift();
    if (!reply) throw new Error('No answer was prepared for this request');
    if (reply.error) {
      const { status, type, code } = reply.error;
      const error = { type, message: 'secret text from Anthropic', ...(code ? { details: { error_code: code } } : {}) };
      return new Response(JSON.stringify({ type: 'error', error }), {
        status,
        headers: { 'content-type': 'application/json', 'x-should-retry': 'false' },
      });
    }
    const usage = { input_tokens: 1000, output_tokens: 100, ...reply.usage };
    const stop = reply.stop ?? 'end_turn';
    const start = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_sequence: null };
    if (!body.stream)
      return Response.json({
        ...start,
        content: (reply.blocks ?? []).map((b) => ('text' in b ? { type: 'text', text: b.text } : b)),
        stop_reason: stop,
        usage,
      });
    const events: { type: string; [key: string]: unknown }[] = [
      {
        type: 'message_start',
        message: { ...start, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } },
      },
    ];
    (reply.blocks ?? []).forEach((b, index) => {
      const isText = 'text' in b;
      events.push(
        {
          type: 'content_block_start',
          index,
          content_block: isText
            ? { type: 'text', text: '' }
            : { type: 'tool_use', id: `toolu_${sent.length}_${index}`, name: b.tool, input: {} },
        },
        {
          type: 'content_block_delta',
          index,
          delta: isText
            ? { type: 'text_delta', text: b.text }
            : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) },
        },
        { type: 'content_block_stop', index },
      );
    });
    if (reply.breaks && reply.breaks !== 'connection')
      events.push({ type: 'error', error: { type: reply.breaks, message: 'secret text from Anthropic' } });
    else if (!reply.breaks)
      events.push(
        { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage },
        { type: 'message_stop' },
      );
    const text = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof globalThis.fetch;
  return {
    fetch,
    sent,
    /** The answers to the next requests, in order. */
    next: (...more: Reply[]) => void replies.push(...more),
    left: () => replies.length,
    clear: () => {
      sent.length = 0;
      replies.length = 0;
    },
  };
}
