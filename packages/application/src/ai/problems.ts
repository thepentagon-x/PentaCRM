/** Everything that can stop an AI answer, and what people are told about it. */
import Anthropic from '@anthropic-ai/sdk';
import type { AiAlert } from '@pentacrm/contracts';
import { DomainError, type ErrorCode } from '@pentacrm/domain';

const CONSOLE = 'the Anthropic Console (platform.claude.com)';
const LATER = 'Try again in a few minutes. The rest of the CRM works as usual.';
interface Text {
  title: string;
  /** For people who can change the settings. */
  admin: string;
  /** For everyone else. Left out when both read the same. */
  others?: string;
  code?: ErrorCode;
}
const ASK = 'Tell an admin. The rest of the CRM works as usual.';

export const PROBLEMS = {
  // Ours
  NOT_SET_UP: {
    title: 'The AI is not set up',
    admin: `Create an API key in ${CONSOLE}, put it in the server settings as ANTHROPIC_API_KEY and restart the CRM.`,
    others: ASK,
    code: 'CONFLICT',
  },
  OFF: {
    title: 'The AI is turned off',
    admin: 'Turn it on in Settings, AI assistant.',
    others: ASK,
    code: 'CONFLICT',
  },
  LIMIT: {
    title: 'The monthly AI limit is reached',
    admin: 'The AI starts again next month. To go on now, raise the limit in Settings, AI assistant.',
    others: 'The AI starts again next month, or when an admin raises the limit. The rest of the CRM works as usual.',
    code: 'CONFLICT',
  },
  // The Anthropic account. These stay until a person solves them.
  KEY: {
    title: 'The Claude API key does not work',
    admin: `The key has expired, was revoked or is wrong. Create a new one in ${CONSOLE}, put it in the server settings as ANTHROPIC_API_KEY and restart the CRM.`,
    others: ASK,
  },
  BILLING: {
    title: 'There is a payment problem with Claude',
    admin: `Anthropic could not charge the account. Check the payment details and the credit balance under Billing in ${CONSOLE}.`,
    others: ASK,
  },
  CREDIT: {
    title: 'Claude refuses every request, probably because the credit ran out',
    admin: `Check the credit balance under Billing in ${CONSOLE} and add credit if it is low. If there is credit, check the spend limits under Limits.`,
    others: ASK,
  },
  SPEND_LIMIT: {
    title: 'The Anthropic account reached its spend limit',
    admin: `Claude answers again next month, or when the limit is raised under Limits in ${CONSOLE}.`,
    others: ASK,
  },
  PERMISSION: {
    title: 'The Claude API key may not be used for this',
    admin: `Check the key and its workspace in ${CONSOLE}, or create a new key.`,
    others: ASK,
  },
  MODEL: {
    title: 'The AI model is not available to this account',
    admin: `The CRM uses Claude Haiku 5.5. Check in ${CONSOLE} that the workspace of the key may use it.`,
    others: ASK,
  },
  // These pass by themselves.
  BUSY: {
    title: 'Too many AI requests at the moment',
    admin: `Wait a minute and try again. If it happens often, ask for higher rate limits in ${CONSOLE}.`,
    others: 'Wait a minute and try again.',
    code: 'RATE_LIMITED',
  },
  OVERLOADED: { title: 'Claude is very busy', admin: LATER },
  DOWN: { title: 'Claude has a problem at the moment', admin: LATER },
  TIMEOUT: { title: 'Claude took too long to answer', admin: 'Try again, or ask for less at once.' },
  CONNECTION: {
    title: 'Claude could not be reached',
    admin: 'Try again. If it keeps happening, check that the server can reach api.anthropic.com.',
    others: LATER,
  },
  // Only this one answer
  DECLINED: { title: 'Claude declined to answer this', admin: 'Ask in another way, or do it without the AI.' },
  CUT_OFF: { title: 'The answer became too long', admin: 'Ask for less at once.' },
  EMPTY: { title: 'Claude gave no answer', admin: 'Try again, or ask in another way.' },
  UNREADABLE: { title: 'The AI gave an answer that could not be used', admin: 'Try again, or do it without the AI.' },
  TOO_LONG: { title: 'This is too much for one question', admin: 'Start a new chat, or ask about less at once.' },
  FAILED: { title: 'Claude could not handle this request', admin: 'Start a new chat, or ask in another way.' },
} satisfies Record<string, Text>;
export type AiProblem = keyof typeof PROBLEMS;

/** A person has to solve these at Anthropic, so admins see them on every page until Claude answers again. */
const ACCOUNT: ReadonlySet<string> = new Set<AiProblem>([
  'KEY',
  'BILLING',
  'CREDIT',
  'SPEND_LIMIT',
  'PERMISSION',
  'MODEL',
]);
export const isAccountProblem = (problem: string): problem is AiProblem => ACCOUNT.has(problem);

export function alertFor(problem: AiProblem, isAdmin: boolean, level: AiAlert['level'] = 'error'): AiAlert {
  const { title, admin, others }: Text = PROBLEMS[problem];
  return { level, title, message: isAdmin ? admin : (others ?? admin) };
}

export function aiError(problem: AiProblem, isAdmin: boolean): DomainError {
  const { title, message } = alertFor(problem, isAdmin);
  const { code = 'UPSTREAM' }: Text = PROBLEMS[problem];
  return new DomainError(code, `${title}. ${message}`, { ai: problem, title, message });
}
/** The problem in an error made by `aiError`. */
export const problemIn = (error: unknown): AiProblem | null =>
  error instanceof DomainError && typeof error.details?.ai === 'string' && error.details.ai in PROBLEMS
    ? (error.details.ai as AiProblem)
    : null;

/**
 * Reads an error of the Anthropic library. Its text is never used: it may change, and it may quote the request.
 * REJECTED means the request itself was refused. An empty credit balance looks the same, so the caller has to find out.
 */
export function problemOf(error: unknown): AiProblem | 'REJECTED' {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return 'TIMEOUT';
  // Not an answer from Anthropic: no connection, or one that broke off halfway.
  if (error instanceof Anthropic.APIConnectionError || !(error instanceof Anthropic.APIError)) return 'CONNECTION';
  if (error.errorCode === 'enforced_spend_limit_reached') return 'SPEND_LIMIT';
  // An error in the middle of an answer has a type but no status of its own.
  switch (error.type) {
    case 'authentication_error':
      return 'KEY';
    case 'billing_error':
      return 'BILLING';
    case 'permission_error':
      return 'PERMISSION';
    case 'not_found_error':
      return 'MODEL';
    case 'rate_limit_error':
      return 'BUSY';
    case 'overloaded_error':
      return 'OVERLOADED';
    case 'timeout_error':
      return 'TIMEOUT';
    case 'api_error':
      return 'DOWN';
  }
  const status: number = error.status ?? 500;
  const known: Record<number, AiProblem> = {
    401: 'KEY',
    402: 'BILLING',
    403: 'PERMISSION',
    404: 'MODEL',
    413: 'TOO_LONG',
    429: 'BUSY',
    504: 'TIMEOUT',
    529: 'OVERLOADED',
  };
  return known[status] ?? (status >= 500 ? 'DOWN' : 'REJECTED');
}
