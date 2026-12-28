import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox, hashPassword, hashToken, newToken, safeEqual, verifyPassword } from './index';

describe('passwords', () => {
  it('verifies the right password only', async () => {
    const stored = await hashPassword('correct horse');
    expect(stored).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(stored, 'correct horse')).toBe(true);
    expect(await verifyPassword(stored, 'wrong')).toBe(false);
    expect(await verifyPassword(null, 'anything')).toBe(false);
  });
});

describe('SecretBox', () => {
  const box = new SecretBox(randomBytes(32).toString('base64'));
  it('round trips and never repeats ciphertext', () => {
    const a = box.seal({ refreshToken: 'abc' }, 'row-1');
    expect(box.open(a, 'row-1')).toEqual({ refreshToken: 'abc' });
    expect(box.seal({ refreshToken: 'abc' }, 'row-1')).not.toBe(a);
    expect(a).not.toContain('abc');
  });
  it('rejects another row, another key and tampering', () => {
    const sealed = box.seal('x', 'row-1');
    expect(() => box.open(sealed, 'row-2')).toThrow();
    expect(() => new SecretBox(randomBytes(32).toString('base64')).open(sealed, 'row-1')).toThrow();
    const parts = sealed.split('.');
    const tag = Buffer.from(parts[2] ?? '', 'base64url');
    const truncated = [parts[0], parts[1], tag.subarray(0, 4).toString('base64url'), parts[3]].join('.');
    expect(() => box.open(truncated, 'row-1')).toThrow(/format/);
    parts[2] = randomBytes(16).toString('base64url');
    expect(() => box.open(parts.join('.'), 'row-1')).toThrow();
  });
});

it('tokens are unique, hashable and comparable', () => {
  expect(newToken()).not.toBe(newToken());
  expect(hashToken('a')).toHaveLength(64);
  expect(safeEqual('abc', 'abc')).toBe(true);
  expect(safeEqual('abc', 'abcd')).toBe(false);
});
