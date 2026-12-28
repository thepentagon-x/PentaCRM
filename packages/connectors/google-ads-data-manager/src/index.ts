import { ProviderError, defineConnector, googleOAuth, type Session } from '@pentacrm/connector-sdk';
import { z } from 'zod';

const digits = (length: number | null, message: string) =>
  z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(length ? new RegExp(`^\\d{${length}}$`) : /^\d{1,20}$/, message));
const account = digits(10, 'Enter the 10-digit customer ID, for example 123-456-7890');

export const settings = z
  .strictObject({
    clientId: z.string().trim().min(10, 'Enter the client ID'),
    /** The account that owns the conversion actions. */
    operatingAccountId: account,
    loginAccountId: account.nullable().default(null),
    qualifiedActionId: digits(null, 'Enter the numeric ID of the conversion action').nullable().default(null),
    wonActionId: digits(null, 'Enter the numeric ID of the conversion action').nullable().default(null),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, for example USD'),
    consentPolicy: z.enum(['require', 'pass_on']).default('require'),
    uploadMode: z.enum(['live', 'validate']).default('validate'),
    schedule: z.enum(['immediately', 'hourly', 'daily']).default('immediately'),
    maxAttempts: z.number().int().min(1).max(10).default(5),
  })
  .refine((c) => c.qualifiedActionId || c.wonActionId, {
    path: ['qualifiedActionId'],
    message: 'Enter at least one conversion action',
  })
  .refine((c) => !c.qualifiedActionId || c.qualifiedActionId !== c.wonActionId, {
    path: ['wonActionId'],
    message: 'Use a different conversion action for each milestone',
  });
export type Settings = z.infer<typeof settings>;

const INGEST = 'https://datamanager.googleapis.com/v1/events:ingest';

const destination = (c: Settings, actionId: string) => ({
  operatingAccount: { accountType: 'GOOGLE_ADS', accountId: c.operatingAccountId },
  ...(c.loginAccountId ? { loginAccount: { accountType: 'GOOGLE_ADS', accountId: c.loginAccountId } } : {}),
  productDestinationId: actionId,
});

/** Sends an invented event with `validateOnly`. Google checks access, accounts and actions, and records nothing. */
async function check(s: Session<Settings>) {
  const actions = [s.config.qualifiedActionId, s.config.wonActionId].filter((a) => a !== null);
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
    if (error.details.status === 403)
      throw new ProviderError(
        'rejected',
        'Google refused. Check the customer IDs, and that the Data Manager API is on.',
      );
    // The click in the test is invented. Being refused only for that means the rest was accepted.
    const fields = z
      .object({
        error: z.object({
          details: z.array(z.looseObject({ fieldViolations: z.array(z.object({ field: z.string() })).default([]) })),
        }),
      })
      .safeParse(error.details.body)
      .data?.error.details.flatMap((d) => d.fieldViolations.map((v) => v.field));
    if (!fields?.length || !fields.every((f) => /ad_?identifiers|gclid/i.test(f)))
      throw error.kind === 'auth'
        ? error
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
      key: 'clientId',
      label: 'Google client ID',
      type: 'text',
      required: true,
      help: 'From a web application client in Google Cloud, with the Data Manager API turned on.',
    },
    { key: 'clientSecret', label: 'Google client secret', type: 'secret', required: true },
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
    { key: 'maxAttempts', label: 'Attempts before giving up', type: 'number', required: false },
  ],
  config: settings,
  oauth: googleOAuth(['https://www.googleapis.com/auth/datamanager']),
  live: { check },
  demo: { check: async () => ({}) },
});
