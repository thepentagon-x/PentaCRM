import { createHttp, type OutgoingConversion, type Session } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { conversions } from './conversions';
import { settings, type Settings } from './index';

const config = settings.parse({
  clientId: 'client-id-123',
  operatingAccountId: '1234567890',
  loginAccountId: '9999999999',
  qualifiedActionId: '11',
  currency: 'USD',
  uploadMode: 'live',
});
function google(status: number, body: object, over: Partial<Settings> = {}) {
  const calls: { url: string; json: unknown }[] = [];
  const http = createHttp(async (url, init) => {
    calls.push({ url: String(url), json: init?.body ? JSON.parse(String(init.body)) : null });
    return Response.json(body, { status });
  });
  const session: Session<Settings> = {
    config: { ...config, ...over },
    secrets: { accessToken: 't' },
    account: null,
    http,
  };
  return { session, calls };
}
const conversion: OutgoingConversion = {
  actionId: '11',
  transactionId: 'penta-1-qualified',
  occurredAt: new Date('2026-05-01T10:00:00Z'),
  value: 1200.5,
  currency: 'EUR',
  origin: 'web',
  adIdentifiers: { gclid: 'Click-ID_1' },
  emailHash: 'a'.repeat(64),
  phoneHash: null,
  consent: { adUserData: 'GRANTED', adPersonalization: 'UNSPECIFIED' },
};

test('an upload has the documented shape, and returns the request ID and warnings', async () => {
  const { session, calls } = google(200, {
    requestId: 'r-1',
    fieldWarnings: [{ field: 'events[0].x', description: 'quotes a value', reason: 'WARNING_REASON_SOMETHING_ODD' }],
  });
  expect(await conversions.upload(session, conversion)).toEqual({
    requestId: 'r-1',
    warnings: ['events[0].x: Something odd'],
  });
  expect(calls).toEqual([
    {
      url: 'https://datamanager.googleapis.com/v1/events:ingest',
      json: {
        validateOnly: false,
        encoding: 'HEX',
        destinations: [
          {
            operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '1234567890' },
            loginAccount: { accountType: 'GOOGLE_ADS', accountId: '9999999999' },
            productDestinationId: '11',
          },
        ],
        events: [
          {
            transactionId: 'penta-1-qualified',
            eventTimestamp: '2026-05-01T10:00:00.000Z',
            eventSource: 'WEB',
            conversionValue: 1200.5,
            currency: 'EUR',
            adIdentifiers: { gclid: 'Click-ID_1' },
            userData: { userIdentifiers: [{ emailAddress: 'a'.repeat(64) }] },
            consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_STATUS_UNSPECIFIED' },
          },
        ],
      },
    },
  ]);
});

test('test mode never looks like a recorded conversion', async () => {
  const { session, calls } = google(200, { requestId: 'r-1' }, { uploadMode: 'validate' });
  expect((await conversions.upload(session, conversion)).requestId).toBeNull();
  expect(calls[0]?.json).toMatchObject({ validateOnly: true });
});

test('a refusal names the field, not its value', async () => {
  const body = {
    error: { details: [{ fieldViolations: [{ field: 'events[0].event_timestamp', description: 'secret@x.org' }] }] },
  };
  const { session } = google(400, body);
  await expect(conversions.upload(session, conversion)).rejects.toThrow(
    'Google did not accept: events[0].event_timestamp',
  );
});

test('the status is what Google says, and nothing better', async () => {
  const status = async (requestStatus: string, reason?: string) =>
    (
      await conversions.status(
        google(200, {
          requestStatusPerDestination: [
            { requestStatus, ...(reason ? { errorInfo: { errorCounts: [{ reason, recordCount: '1' }] } } : {}) },
          ],
        }).session,
        'r 1',
      )
    ).state;
  expect(await status('PROCESSING')).toBe('processing');
  expect(await status('REQUEST_STATUS_UNKNOWN')).toBe('processing');
  expect(await status('SOMETHING_NEW')).toBe('processing');
  expect(await status('SUCCESS')).toBe('succeeded');
  expect(await status('FAILED')).toBe('failed');
  expect(await status('PARTIAL_SUCCESS', 'PROCESSING_ERROR_REASON_EXPIRED_CLICK')).toBe('failed');
  expect(await status('FAILED', 'PROCESSING_ERROR_REASON_TOO_RECENT_CLICK')).toBe('try_again');
  expect(await status('FAILED', 'PROCESSING_ERROR_REASON_DUPLICATE_TRANSACTION_ID')).toBe('succeeded');
  expect((await conversions.status(google(200, {}).session, 'r')).state).toBe('processing');
});
