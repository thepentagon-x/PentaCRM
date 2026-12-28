import { expect, test } from 'vitest';
import { isPublicAddress, isPublicHttps, postPublic } from './public-https';

test('only public addresses are accepted', () => {
  for (const a of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) expect(isPublicAddress(a), a).toBe(true);
  for (const a of [
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'not an address',
  ])
    expect(isPublicAddress(a), a).toBe(false);
  // The URL parser turns other spellings into the normal one first.
  for (const u of [
    'http://example.com',
    'https://localhost/x',
    'https://127.1/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://[::1]/',
    'https://user:pass@example.com/',
    'nonsense',
  ])
    expect(isPublicHttps(u), u).toBe(false);
  expect(isPublicHttps('https://hooks.example.com/a?b=c')).toBe(true);
});

test('a name that leads to our own network is refused when it is looked up', async () => {
  // This public name always answers 127.0.0.1. Without internet it cannot be reached, which is refused as well.
  await expect(postPublic('https://localtest.me/', {}, {})).rejects.toThrow(/not a public address|not be reached/);
  await expect(postPublic('https://127.0.0.1/', {}, {})).rejects.toThrow(/public https/);
});
