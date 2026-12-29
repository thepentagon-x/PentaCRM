import {
  ProviderError,
  defineConnector,
  isSameSecret,
  type IncomingEvent,
  type Session,
} from '@pentacrm/connector-sdk';
import { z } from 'zod';
import { cleaned, labelsOf, toLead } from './read';

export { toLead } from './read';

const MIN_KEY = 32;
const MAX_FIELDS = 500;
const payload = z.object({ values: z.record(z.string(), z.unknown()) });

/** The key travels in a header, so it is never part of what is stored. */
function verify(s: Session<unknown>, headers: Record<string, string | undefined>): void {
  const given = headers['x-api-key'] ?? /^Bearer (.+)$/i.exec(headers.authorization ?? '')?.[1] ?? '';
  const key = s.secrets.apiKey ?? '';
  if (key.length < MIN_KEY || !isSameSecret(given.trim(), key))
    throw new ProviderError('auth', 'Missing or invalid API key. Send it in the x-api-key header.');
}

function parseBody(body: Buffer, contentType: string): Record<string, unknown> {
  if (/^application\/x-www-form-urlencoded/i.test(contentType)) {
    const form = new URLSearchParams(body.toString('utf8'));
    // A name that is sent more than once is a group of checkboxes.
    return Object.fromEntries(
      [...new Set(form.keys())].map((key) => {
        const all = form.getAll(key);
        return [key, all.length > 1 ? all : all[0]];
      }),
    );
  }
  if (contentType && !/^(application\/([\w.-]+\+)?json|text\/plain)\b/i.test(contentType))
    throw new ProviderError('rejected', 'Send the form as application/json or application/x-www-form-urlencoded');
  let value: unknown;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch {
    throw new ProviderError('rejected', 'The request is not valid JSON');
  }
  const object = z.record(z.string(), z.unknown()).safeParse(value);
  if (!object.success) throw new ProviderError('rejected', 'Send one JSON object with the form fields');
  return object.data;
}

/**
 * The sender's own ID of this submission, so sending it again adds nothing. A plain `id` is not used: forms often put
 * the ID of the form there, and every later answer would then look like a repeat.
 */
function idOf(values: Record<string, unknown>, headers: Record<string, string | undefined>): string | null {
  const mongo = typeof values._id === 'string' && /^[0-9a-f]{24}$/i.test(values._id) ? values._id : undefined;
  const given = [headers['idempotency-key'], values.submissionId, values.submission_id, values.submissionKey, mongo]
    .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
    .find(Boolean);
  if (given && given.length > 200) throw new ProviderError('rejected', 'Use a submissionId of at most 200 characters');
  return given ?? null;
}

function event(raw: Record<string, unknown>, headers: Record<string, string | undefined>): IncomingEvent {
  if (Object.keys(raw).length > MAX_FIELDS)
    throw new ProviderError('rejected', `Send at most ${MAX_FIELDS} fields at once`);
  const values = cleaned(raw) as Record<string, unknown>;
  const submissionId = idOf(values, headers);
  const labels = labelsOf(values);
  return {
    // Two forms may both count from 1, so an ID only repeats within its own form.
    externalId: submissionId ? `${labels.formType ?? 'form'}: ${submissionId}` : crypto.randomUUID(),
    isTest: false,
    payload: { ...labels, submissionId, values },
  };
}
/** Invented values. */
const sample = () =>
  event(
    {
      name: 'Sample Person',
      email: 'sample.person@example.com',
      phone: '+12025550123',
      message: 'This is a test from the CRM.',
      formType: 'Test form',
      utm_source: 'newsletter',
      preferredTime: 'In the morning',
    },
    {},
  );
const read = async (_session: unknown, stored: unknown) => toLead(payload.parse(stored).values);

export const websiteForms = defineConnector({
  key: 'website-forms',
  version: '1.0.0',
  name: 'Website forms API',
  description: 'Lets the server behind your own website forms add every submission as a lead.',
  category: 'website',
  scope: 'workspace',
  capabilities: ['webhooks', 'leads'],
  configFields: [
    {
      key: 'apiKey',
      label: 'API key',
      type: 'secret',
      required: true,
      minLength: MIN_KEY,
      canCreate: true,
      help: 'The server behind your forms sends this key. Never put it in the code of a web page.',
    },
  ],
  config: z.strictObject({}),
  path: '/submissions',
  live: {
    // The forms call us, so there is nobody to ask.
    async check(s) {
      if ((s.secrets.apiKey ?? '').length < MIN_KEY)
        throw new ProviderError('rejected', `Use an API key of at least ${MIN_KEY} characters`);
      return {};
    },
    webhooks: {
      verify,
      receive(s, request) {
        verify(s, request.headers);
        return [event(parseBody(request.body, request.headers['content-type'] ?? ''), request.headers)];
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
