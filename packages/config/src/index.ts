import { z } from 'zod';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** Not set and empty mean the same, because Compose passes empty text. */
const optional = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    API_HOST: z.string().default('127.0.0.1'),
    API_PORT: z.coerce.number().int().default(4100),
    WORKER_HEALTH_PORT: z.coerce.number().int().default(4101),
    WEB_ORIGIN: z.url().default('http://localhost:3100'),
    FORM_ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 random bytes encoded as base64'),
    SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
    UPLOAD_DIR: z.string().default('./uploads'),
    /** Requests a minute for each address. */
    RATE_LIMIT_API: z.coerce.number().int().positive().default(600),
    /** Answers sent through public forms. */
    RATE_LIMIT_FORMS: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_WEBHOOKS: z.coerce.number().int().positive().default(1200),
    RATE_LIMIT_CONNECTORS: z.coerce.number().int().positive().default(30),
    /** Calls to outside services a minute, for all workers together. */
    RATE_LIMIT_PROVIDERS: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_AUTH: z.coerce.number().int().positive().default(20),
    /** smtp:// or smtps:// address for password emails. Without it, admins create the links. */
    SMTP_URL: z.union([z.literal('').transform(() => undefined), z.url({ protocol: /^smtps?$/ })]).optional(),
    MAIL_FROM: z.string().default('PentaCRM <no-reply@localhost>'),
    /** One Google app for Gmail and Google Ads. Without it, nobody can connect them. */
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    /** Turns on the AI features. Without it they are not shown. */
    ANTHROPIC_API_KEY: optional,
    /** Questions to the AI a minute, for each person. */
    RATE_LIMIT_AI: z.coerce.number().int().positive().default(20),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DEMO_MODE: flag,
    DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
    /** Proxy addresses or CIDR ranges allowed to set X-Forwarded-For, comma separated. Empty trusts none. */
    TRUSTED_PROXIES: z.string().default(''),
  })
  .refine((c) => !c.GOOGLE_CLIENT_ID === !c.GOOGLE_CLIENT_SECRET, {
    path: ['GOOGLE_CLIENT_SECRET'],
    message: 'set both the Google client ID and secret, or neither',
  });

export type AppConfig = z.infer<typeof schema>;

/** The apps this installation has registered with sign-in providers. */
export const oauthAppsOf = ({ GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret }: AppConfig) =>
  clientId && clientSecret ? { google: { clientId, clientSecret } } : {};

/** Reads and validates the environment. Error text names the variables but never prints their values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment. Check .env against .env.example:\n${problems}`);
}
