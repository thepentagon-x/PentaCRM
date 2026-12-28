import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

// OWASP argon2id baseline: 19 MiB, 2 passes, 1 lane. The library's default algorithm is argon2id.
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, ARGON);

let dummyHash: Promise<string> | undefined;

/** With no stored hash, does the same work anyway so timing does not reveal whether an account exists. */
export async function verifyPassword(stored: string | null | undefined, password: string): Promise<boolean> {
  if (!stored) {
    dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    await verify(await dummyHash, password);
    return false;
  }
  return verify(stored, password);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export const hmacSha256Hex = (secret: string, body: string | Buffer) =>
  createHmac('sha256', secret).update(body).digest('hex');

const GCM = { authTagLength: 16 };
const IV_BYTES = 12;

/** AES-256-GCM for integration credentials. Output is `v1.iv.tag.ciphertext`. */
export class SecretBox {
  readonly #key: Buffer;

  constructor(base64Key: string) {
    this.#key = Buffer.from(base64Key, 'base64');
    if (this.#key.length !== 32) throw new Error('Encryption key must be 32 bytes');
  }

  /** `context` ties the ciphertext to its row, so it cannot be copied to another. */
  seal(value: unknown, context: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv, GCM).setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return ['v1', ...[iv, cipher.getAuthTag(), body].map((b) => b.toString('base64url'))].join('.');
  }

  open<T>(sealed: string, context: string): T {
    const [version, iv, tag, body] = sealed.split('.');
    if (version !== 'v1' || !iv || !tag || !body) throw new Error('Unrecognised secret format');
    const ivBytes = Buffer.from(iv, 'base64url');
    const tagBytes = Buffer.from(tag, 'base64url');
    // Node accepts shorter tags unless told otherwise, and a short tag can be forged by guessing.
    if (ivBytes.length !== IV_BYTES || tagBytes.length !== GCM.authTagLength) {
      throw new Error('Unrecognised secret format');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.#key, ivBytes, GCM)
      .setAAD(Buffer.from(context))
      .setAuthTag(tagBytes);
    const plain = Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]);
    return JSON.parse(plain.toString('utf8')) as T;
  }
}
