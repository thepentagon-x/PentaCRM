import { expect, test } from 'vitest';
import { loadConfig, oauthAppsOf } from './index';

const base = {
  DATABASE_URL: 'postgresql://x@localhost/x',
  REDIS_URL: 'redis://localhost',
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};
const load = (id?: string, secret?: string) =>
  oauthAppsOf(loadConfig({ ...base, GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret }));

test('the Google app is complete or absent', () => {
  expect([load(), load('', '')]).toEqual([{}, {}]);
  expect(load(' the-id ', 'the-secret')).toEqual({ google: { clientId: 'the-id', clientSecret: 'the-secret' } });
  expect(() => load('the-id', '')).toThrow(/GOOGLE_CLIENT_SECRET/);
  // The message names the variable and not its value.
  let text = '';
  try {
    load('', 'the-secret');
  } catch (error) {
    text = String(error);
  }
  expect(text).toMatch(/GOOGLE_CLIENT_SECRET/);
  expect(text).not.toContain('the-secret');
});
