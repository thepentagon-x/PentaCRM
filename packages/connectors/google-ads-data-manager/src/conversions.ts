/**
 * Conversions through the Data Manager API.
 * https://developers.google.com/data-manager/api/devguides/events/google-ads/offline/send-events
 */
import {
  ProviderError,
  type Consent,
  type ConversionOperations,
  type ConversionSettings,
} from '@pentacrm/connector-sdk';
import { z } from 'zod';
import { INGEST, destination } from './destination';
import type { Settings } from './index';

const CONSENT: Record<Consent, string> = {
  GRANTED: 'CONSENT_GRANTED',
  DENIED: 'CONSENT_DENIED',
  UNSPECIFIED: 'CONSENT_STATUS_UNSPECIFIED',
};
const ORIGIN = { web: 'WEB', phone: 'PHONE', message: 'MESSAGE', other: 'OTHER' } as const;

const refusal = z.object({
  error: z.object({
    details: z.array(z.looseObject({ fieldViolations: z.array(z.object({ field: z.string() })).default([]) })),
  }),
});
/** Names of the fields Google refused. Never their values. */
export const violations = (error: ProviderError): string[] =>
  refusal
    .safeParse(error.details.body)
    .data?.error.details.flatMap((d) => d.fieldViolations.map((v) => v.field.slice(0, 120))) ?? [];

/** A refusal in words that say what to do. */
export function explain(error: ProviderError): ProviderError {
  if (error.canRetry || error.kind === 'auth') return error;
  if (error.details.status === 403)
    return new ProviderError(
      'rejected',
      'Google refused. Check the customer IDs, and that the Data Manager API is on.',
      error.details,
    );
  const fields = [...new Set(violations(error))].slice(0, 5);
  return new ProviderError(
    'rejected',
    fields.length > 0 ? `Google did not accept: ${fields.join(', ')}` : error.message,
    error.details,
  );
}

const readable = (code: string) =>
  code
    .replace(/^(PROCESSING_(ERROR|WARNING)_(REASON_)?|WARNING_REASON_)/, '')
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase());
const REASONS: Record<string, string> = {
  PROCESSING_ERROR_REASON_EVENT_TOO_OLD: 'The conversion is older than Google accepts',
  PROCESSING_ERROR_REASON_EXPIRED_CLICK: 'The ad click is older than the conversion window',
  PROCESSING_ERROR_REASON_CLICK_NOT_FOUND: 'Google found no ad click for this lead',
  PROCESSING_ERROR_REASON_INVALID_CLICK: 'The click did not come from a Google Ads campaign',
  PROCESSING_ERROR_REASON_INVALID_GCLID: 'The click ID (gclid) is not valid',
  PROCESSING_ERROR_REASON_DENIED_CONSENT: 'The consent does not allow using this conversion',
  PROCESSING_ERROR_REASON_CONVERSION_PRECEDES_CLICK: 'The conversion is dated before the ad click',
  PROCESSING_ERROR_REASON_INVALID_OPERATING_ACCOUNT_FOR_CLICK: 'The ad click belongs to another Google Ads account',
  PROCESSING_ERROR_OPERATING_ACCOUNT_MISMATCH_FOR_AD_IDENTIFIER: 'The ad click belongs to another Google Ads account',
  PROCESSING_ERROR_REASON_DESTINATION_ACCOUNT_ENHANCED_CONVERSIONS_TERMS_NOT_SIGNED:
    'Accept the enhanced conversions terms in Google Ads first',
};
/** Google says these pass with time. */
const TEMPORARY = new Set([
  'PROCESSING_ERROR_REASON_INTERNAL_ERROR',
  'PROCESSING_ERROR_REASON_TOO_RECENT_CLICK',
  'PROCESSING_ERROR_REASON_TOO_RECENT_CALL',
  'PROCESSING_ERROR_REASON_DESTINATION_TOO_RECENTLY_CREATED',
]);
const ALREADY_RECORDED = 'PROCESSING_ERROR_REASON_DUPLICATE_TRANSACTION_ID';

const counts = z.array(z.object({ reason: z.string().default('') })).default([]);
const ingestAnswer = z.object({
  requestId: z.string().optional(),
  fieldWarnings: z.array(z.object({ field: z.string().default(''), reason: z.string().default('') })).default([]),
});
const statusAnswer = z.object({
  requestStatusPerDestination: z
    .array(
      z.object({
        requestStatus: z.string().default('REQUEST_STATUS_UNKNOWN'),
        errorInfo: z.object({ errorCounts: counts }).optional(),
        warningInfo: z.object({ warningCounts: counts }).optional(),
      }),
    )
    .default([]),
});

export const conversions: ConversionOperations<Settings> = {
  settings: (c): ConversionSettings => ({
    // Settings saved before Not qualified existed do not have it.
    actionIds: {
      QUALIFIED: c.qualifiedActionId,
      NOT_QUALIFIED: c.notQualifiedActionId ?? null,
      CLOSED_WON: c.wonActionId,
    },
    currency: c.currency,
    consentPolicy: c.consentPolicy,
    schedule: c.schedule,
    maxAttempts: c.maxAttempts,
    // Settings saved before this one existed.
    retryDelayMinutes: c.retryDelayMinutes ?? 5,
  }),

  // ponytail: one conversion for each request. Google takes 2,000 at once, if volume ever calls for it.
  async upload(s, c) {
    const validateOnly = s.config.uploadMode !== 'live';
    const identifiers = [
      ...(c.emailHash ? [{ emailAddress: c.emailHash }] : []),
      ...(c.phoneHash ? [{ phoneNumber: c.phoneHash }] : []),
    ];
    try {
      const answer = await s.http(INGEST, {
        method: 'POST',
        schema: ingestAnswer,
        token: s.secrets.accessToken,
        json: {
          validateOnly,
          encoding: 'HEX',
          destinations: [destination(s.config, c.actionId)],
          events: [
            {
              transactionId: c.transactionId,
              eventTimestamp: c.occurredAt.toISOString(),
              eventSource: ORIGIN[c.origin],
              ...(c.value === null ? {} : { conversionValue: c.value, currency: c.currency }),
              // Click IDs go as they came. Only email addresses and phone numbers are hashed.
              ...(c.adIdentifiers ? { adIdentifiers: c.adIdentifiers } : {}),
              ...(identifiers.length > 0 ? { userData: { userIdentifiers: identifiers } } : {}),
              consent: {
                adUserData: CONSENT[c.consent.adUserData],
                adPersonalization: CONSENT[c.consent.adPersonalization],
              },
            },
          ],
        },
      });
      const warnings = answer.fieldWarnings.map((w) => `${w.field}: ${readable(w.reason)}`.slice(0, 300));
      if (!validateOnly && !answer.requestId)
        throw new ProviderError('rejected', 'Google gave no request ID, so the result cannot be followed');
      return { requestId: validateOnly ? null : (answer.requestId ?? null), warnings };
    } catch (error) {
      throw error instanceof ProviderError ? explain(error) : error;
    }
  },

  async status(s, requestId) {
    const { requestStatusPerDestination: all } = await s.http(
      `https://datamanager.googleapis.com/v1/requestStatus:retrieve?requestId=${encodeURIComponent(requestId)}`,
      { schema: statusAnswer, token: s.secrets.accessToken },
    );
    const codes = [...new Set(all.flatMap((d) => d.errorInfo?.errorCounts.map((e) => e.reason) ?? []))];
    const warnings = all.flatMap((d) => d.warningInfo?.warningCounts.map((w) => readable(w.reason)) ?? []);
    const failed = all.some((d) => d.requestStatus === 'FAILED' || d.requestStatus === 'PARTIAL_SUCCESS');
    if (failed) {
      if (codes.length > 0 && codes.every((c) => c === ALREADY_RECORDED))
        return { state: 'succeeded', reasons: [], warnings: [...warnings, 'Google already had this conversion'] };
      return {
        state: codes.length > 0 && codes.every((c) => TEMPORARY.has(c)) ? 'try_again' : 'failed',
        reasons: codes.length > 0 ? codes.map((c) => REASONS[c] ?? readable(c)) : ['Google gave no reason'],
        warnings,
      };
    }
    const done = all.length > 0 && all.every((d) => d.requestStatus === 'SUCCESS');
    return { state: done ? 'succeeded' : 'processing', reasons: [], warnings };
  },
};

/** Accepts everything and confirms it at the first status check. Contacts nobody. */
export const demoConversions: ConversionOperations<Settings> = {
  settings: () => ({
    actionIds: { QUALIFIED: 'demo-qualified', NOT_QUALIFIED: 'demo-not-qualified', CLOSED_WON: 'demo-won' },
    currency: null,
    consentPolicy: 'require',
    schedule: 'immediately',
    maxAttempts: 5,
    retryDelayMinutes: 1,
  }),
  upload: async (_s, c) => ({ requestId: `demo-${c.transactionId}`, warnings: [] }),
  status: async () => ({ state: 'succeeded', reasons: [], warnings: [] }),
};
