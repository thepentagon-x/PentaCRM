import { ProviderError, defineConnector, googleOAuth, type Session } from '@pentacrm/connector-sdk';
import { z } from 'zod';
import { conversions, demoConversions, explain, violations } from './conversions';
import { INGEST, destination } from './destination';

const digits = (length: number | null, message: string) =>
  z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(length ? new RegExp(`^\\d{${length}}$`) : /^\d{1,20}$/, message));
const account = digits(10, 'Enter the 10-digit customer ID, for example 123-456-7890');

export const settings = z
  .strictObject({
    /** The account that owns the conversion actions. */
    operatingAccountId: account,
    loginAccountId: account.nullable().default(null),
    qualifiedActionId: digits(null, 'Enter the numeric ID of the conversion action').nullable().default(null),
    notQualifiedActionId: digits(null, 'Enter the numeric ID of the conversion action').nullable().default(null),
    wonActionId: digits(null, 'Enter the numeric ID of the conversion action').nullable().default(null),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, for example USD'),
    consentPolicy: z.enum(['require', 'pass_on']).default('require'),
    uploadMode: z.enum(['live', 'validate']).default('validate'),
    schedule: z.enum(['immediately', 'hourly', 'daily']).default('immediately'),
    maxAttempts: z.number().int().min(1).max(10).default(5),
    retryDelayMinutes: z.number().int().min(1).max(1440).default(5),
  })
  .refine((c) => c.qualifiedActionId || c.wonActionId, {
    path: ['qualifiedActionId'],
    message: 'Enter at least one conversion action',
  })
  .superRefine((c, ctx) => {
    // Good and bad leads under one action would teach Google the opposite of what is meant.
    const used = new Set<string>();
    for (const key of ['qualifiedActionId', 'notQualifiedActionId', 'wonActionId'] as const) {
      const action = c[key];
      if (action && used.has(action))
        ctx.addIssue({ code: 'custom', path: [key], message: 'Use a different conversion action for each milestone' });
      if (action) used.add(action);
    }
  });
export type Settings = z.infer<typeof settings>;

/** Sends an invented event with `validateOnly`. Google checks access, accounts and actions, and records nothing. */
async function check(s: Session<Settings>) {
  const actions = [s.config.qualifiedActionId, s.config.notQualifiedActionId, s.config.wonActionId].filter(
    // Settings saved before Not qualified existed do not have it.
    (a): a is string => !!a,
  );
  try {
    await s.http(INGEST, {
      method: 'POST',
      schema: z.unknown(),
      token: s.secrets.accessToken,
      json: {
        validateOnly: true,
        destinations: actions.map((a) => destination(s.config, a)),
        events: [
          {
            eventTimestamp: new Date().toISOString(),
            transactionId: 'penta-connection-check',
            eventSource: 'WEB',
            adIdentifiers: { gclid: 'penta-connection-check' },
          },
        ],
      },
    });
  } catch (error) {
    if (!(error instanceof ProviderError) || error.canRetry) throw error;
    // The click in the test is invented. Being refused only for that means the rest was accepted.
    const fields = violations(error);
    if (fields.length === 0 || !fields.every((f) => /ad_?identifiers|gclid/i.test(f)))
      throw error.kind === 'auth' || error.details.status === 403
        ? explain(error)
        : new ProviderError('rejected', 'Google did not accept these settings. Check the customer and action IDs.');
  }
  return { account: s.config.operatingAccountId.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') };
}

export const googleAdsDataManager = defineConnector<Settings>({
  key: 'google-ads-data-manager',
  version: '1.0.0',
  name: 'Google Ads conversions',
  description: 'Tells Google Ads when a lead qualifies or is won, so bidding can learn from real results.',
  category: 'advertising',
  scope: 'workspace',
  capabilities: ['conversions'],
  configFields: [
    {
      key: 'operatingAccountId',
      label: 'Conversion customer ID',
      type: 'text',
      required: true,
      help: 'The Google Ads account that owns the conversion actions, for example 123-456-7890.',
    },
    {
      key: 'loginAccountId',
      label: 'Manager account ID',
      type: 'text',
      required: false,
      help: 'Only when you sign in through a manager account.',
    },
    {
      key: 'qualifiedActionId',
      label: 'Conversion action ID for Qualified',
      type: 'text',
      required: false,
      help: 'The number after ctId= in the address of the conversion action. Its name does not work here.',
    },
    {
      key: 'notQualifiedActionId',
      label: 'Conversion action ID for Not qualified',
      type: 'text',
      required: false,
      help: 'Sent with the value 0. Keep this action Secondary in Google Ads. As Primary, Google would look for more such leads.',
    },
    { key: 'wonActionId', label: 'Conversion action ID for Closed won', type: 'text', required: false },
    { key: 'currency', label: 'Default currency', type: 'text', required: true, help: 'For example USD.' },
    {
      key: 'consentPolicy',
      label: 'Consent',
      type: 'select',
      required: true,
      help: 'Consent is only ever what the lead or your site recorded. It is never filled in for them.',
      options: [
        { value: 'require', label: 'Send only leads who agreed' },
        { value: 'pass_on', label: 'Send all except refusals, with the recorded consent' },
      ],
    },
    {
      key: 'uploadMode',
      label: 'Mode',
      type: 'select',
      required: true,
      options: [
        { value: 'validate', label: 'Test only: Google checks but records nothing' },
        { value: 'live', label: 'Live: conversions are recorded' },
      ],
    },
    {
      key: 'schedule',
      label: 'Send',
      type: 'select',
      required: true,
      options: [
        { value: 'immediately', label: 'As soon as it happens' },
        { value: 'hourly', label: 'Every hour' },
        { value: 'daily', label: 'Once a day' },
      ],
    },
    { key: 'maxAttempts', label: 'Attempts before giving up', type: 'number', required: false, help: '5 when empty.' },
    {
      key: 'retryDelayMinutes',
      label: 'Minutes before the second attempt',
      type: 'number',
      required: false,
      help: '5 when empty. Each further attempt waits twice as long.',
    },
  ],
  config: settings,
  oauth: googleOAuth(['https://www.googleapis.com/auth/datamanager']),
  live: { check, conversions },
  demo: { check: async () => ({}), conversions: demoConversions },
});
