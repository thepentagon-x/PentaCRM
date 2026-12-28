import type { Settings } from './index';

export const INGEST = 'https://datamanager.googleapis.com/v1/events:ingest';

/** `productDestinationId` is the number of the conversion action. Its name belongs nowhere in the request. */
export const destination = (c: Settings, actionId: string) => ({
  operatingAccount: { accountType: 'GOOGLE_ADS', accountId: c.operatingAccountId },
  ...(c.loginAccountId ? { loginAccount: { accountType: 'GOOGLE_ADS', accountId: c.loginAccountId } } : {}),
  productDestinationId: actionId,
});
