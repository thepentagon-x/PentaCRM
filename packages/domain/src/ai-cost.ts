/** Token counts of one request to Claude. `input` is what was neither read from nor written to its cache. */
export interface AiTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Claude Haiku 5.5, US dollars for a million tokens. A prompt over 100,000 tokens costs five times as much. */
const PRICE = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 };
const LONG_PROMPT = 100_000;

export function aiCost(t: AiTokens): number {
  const factor = t.input + t.cacheRead + t.cacheWrite > LONG_PROMPT ? 5 : 1;
  const dollars =
    t.input * PRICE.input + t.output * PRICE.output + t.cacheRead * PRICE.cacheRead + t.cacheWrite * PRICE.cacheWrite;
  return (factor * dollars) / 1_000_000;
}

/** People are warned at 80%, so the AI does not stop without notice. */
export const aiLimitState = (spent: number, limit: number): 'OK' | 'NEAR' | 'REACHED' =>
  spent >= limit ? 'REACHED' : spent >= limit * 0.8 ? 'NEAR' : 'OK';
