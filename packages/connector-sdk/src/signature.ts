import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();
/** Takes the same time whether the first or the last letter is wrong. */
export const isSameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const hmac = (algorithm: 'sha1' | 'sha256', secret: string, data: string | Buffer) =>
  createHmac(algorithm, secret).update(data);
