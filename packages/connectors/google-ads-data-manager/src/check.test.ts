import { createHttp } from '@pentacrm/connector-sdk';
import { expect, test } from 'vitest';
import { googleAdsDataManager, settings } from './index';

const valid = {
  operatingAccountId: '123-456-7890',
  qualifiedActionId: '11',
  currency: 'USD',
};

test('settings are safe by default and refuse mix-ups', () => {
  const parsed = settings.parse(valid);
  // Nothing is recorded in Google Ads, and nobody's consent is assumed, until an admin says so.
  expect(parsed).toMatchObject({ operatingAccountId: '1234567890', uploadMode: 'validate', consentPolicy: 'require' });
  for (const wrong of [
    { operatingAccountId: '123' },
    { qualifiedActionId: 'Qualified lead' },
    { qualifiedActionId: undefined },
    { wonActionId: '11' },
    { notQualifiedActionId: '11' },
    { notQualifiedActionId: '22', wonActionId: '22' },
    { currency: 'dollars' },
  ])
    expect(settings.safeParse({ ...valid, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
});

const check = (status: number, body: object) => {
  let sent: unknown;
  const http = createHttp(async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    return Response.json(body, { status });
  });
  const session = { config: settings.parse(valid), secrets: { accessToken: 't' }, account: null, http };
  return { result: googleAdsDataManager.live.check(session), sent: () => sent };
};
const violation = (field: string) => ({ error: { details: [{ fieldViolations: [{ field }] }] } });

test('the check records nothing and explains a refusal', async () => {
  const ok = check(200, {});
  expect(await ok.result).toEqual({ account: '123-456-7890' });
  expect(ok.sent()).toMatchObject({ validateOnly: true, destinations: [{ productDestinationId: '11' }] });
  expect(await check(400, violation('events[0].ad_identifiers.gclid')).result).toBeTruthy();
  await expect(check(400, violation('destinations[0]')).result).rejects.toThrow(/customer and action IDs/);
  await expect(check(403, {}).result).rejects.toThrow(/Data Manager API/);
});
