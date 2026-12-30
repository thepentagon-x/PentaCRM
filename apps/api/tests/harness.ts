import { FileStore, createClaude, type Mail } from '@pentacrm/application';
import { SecretBox } from '@pentacrm/auth';
import { loadConfig, oauthAppsOf } from '@pentacrm/config';
import { createHttp } from '@pentacrm/connector-sdk';
import { connectors } from '@pentacrm/connectors';
import { createTestDb, seedDemo } from '@pentacrm/database/testing';
import { DEMO_USERS, type DemoUserKey } from '@pentacrm/demo-data';
import type { InjectOptions } from 'fastify';
import { Redis } from 'ioredis';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app';

export const PASSWORD = 'Test-password-2026';
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The real app on its own database, with the demo records. Only outgoing mail is replaced. */
export async function startApi(env: Record<string, string> = {}) {
  const { db, url, drop } = await createTestDb();
  await seedDemo(db, PASSWORD);
  const config = loadConfig({
    REDIS_URL: 'redis://127.0.0.1:6390',
    ...process.env,
    DATABASE_URL: url,
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    WEB_ORIGIN: 'http://localhost:3100',
    LOG_LEVEL: 'silent',
    GOOGLE_CLIENT_ID: 'client-id-12345',
    GOOGLE_CLIENT_SECRET: 'very-secret-client-value',
    RATE_LIMIT_API: '100000',
    RATE_LIMIT_AUTH: '1000',
    ...env,
  });
  const redis = new Redis(config.REDIS_URL, { keyPrefix: `test:${crypto.randomUUID()}:` });
  const uploads = await mkdtemp(path.join(tmpdir(), 'pentacrm-test-'));
  const mails: Mail[] = [];
  const mail = { enabled: true };
  /** Stands in for every outside service. A test that forgets to replace it fails instead of calling out. */
  const outside: { fetch: typeof fetch } = {
    fetch: (url) => Promise.reject(new Error(`Unexpected request to ${String(url)}`)),
  };
  const deps = {
    config,
    db,
    redis,
    files: new FileStore(uploads),
    webOrigin: config.WEB_ORIGIN,
    demoMode: true,
    secrets: new SecretBox(config.ENCRYPTION_KEY),
    connectors,
    oauthApps: oauthAppsOf(config),
    http: createHttp((...args) => outside.fetch(...args)),
    claude: createClaude(config.ANTHROPIC_API_KEY, (...args) => outside.fetch(...args)),
    get sendMail() {
      return mail.enabled ? async (m: Mail) => void mails.push(m) : null;
    },
  };
  const app = await buildApp(deps);

  /** Sends one request and returns the status and parsed body. */
  const send = async (options: InjectOptions) => {
    const res = await app.inject({ ...options, headers: { 'x-pentacrm': '1', ...options.headers } });
    const json = res.headers['content-type']?.toString().includes('application/json') && res.body;
    // Tests read many different shapes, so bodies are left untyped here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.statusCode, body: (json ? JSON.parse(res.body) : null) as any, res };
  };
  const signIn = async (email: string, password = PASSWORD) => {
    const { status, res } = await send({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } });
    const cookie = res.cookies[0];
    if (status !== 200 || !cookie) throw new Error(`Sign-in answered ${status}`);
    return clientFor(`${cookie.name}=${cookie.value}`);
  };
  const clientFor = (cookie: string) => {
    const call = (method: Method, url: string, payload?: object, headers = {}) =>
      send({ method, url: `/api/v1${url}`, headers: { cookie, ...headers }, ...(payload ? { payload } : {}) });
    return Object.assign(call, { cookie });
  };
  const as = (key: DemoUserKey) => signIn(DEMO_USERS.find((u) => u.key === key)?.email ?? '');
  const userId = async (key: DemoUserKey) =>
    (await db.user.findFirstOrThrow({ where: { email: DEMO_USERS.find((u) => u.key === key)?.email } })).id;

  return {
    app,
    deps,
    db,
    mails,
    mail,
    outside,
    send,
    signIn,
    clientFor,
    as,
    userId,
    stop: async () => {
      await app.close();
      redis.disconnect();
      await drop();
      await rm(uploads, { recursive: true, force: true });
    },
  };
}
export type Api = Awaited<ReturnType<typeof startApi>>;
export type Client = Awaited<ReturnType<Api['as']>>;
