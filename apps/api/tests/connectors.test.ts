import { openConnection, sendQueuedEmail, syncConnection } from '@pentacrm/application';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let priya: Client;
let tom: Client;

/** A small Google: tokens, one mailbox, and a list of everything that was asked. */
const google = {
  calls: [] as { path: string; form: URLSearchParams; auth: string | null; body: string }[],
  tokenStatus: 200,
  sendStatus: 200,
  profileStatus: 200,
  history: [] as string[],
  recent: [] as string[],
  mail: {} as Record<string, object>,
};
const b64 = (s: string) => Buffer.from(s).toString('base64url');
function mail(id: string, from: string, subject: string, options: { headers?: object; file?: boolean } = {}) {
  const headers = {
    From: from,
    To: 'priya@gmail.example',
    Subject: subject,
    'Message-ID': `<${id}@x>`,
    ...options.headers,
  };
  google.mail[id] = {
    id,
    threadId: `t-${id}`,
    labelIds: ['INBOX', 'UNREAD'],
    internalDate: String(Date.now()),
    payload: {
      mimeType: 'multipart/mixed',
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      body: { size: 0 },
      parts: [
        { mimeType: 'text/plain', body: { size: 1, data: b64('Body text') } },
        ...(options.file
          ? [{ mimeType: 'text/plain', filename: 'plan.txt', body: { size: 4, attachmentId: 'f' } }]
          : []),
      ],
    },
  };
}
const fakeGoogle: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const path = `${url.hostname}${url.pathname}`;
  const form = new URLSearchParams(init?.body instanceof URLSearchParams ? init.body : '');
  const body = init?.body instanceof Uint8Array ? Buffer.from(init.body).toString() : '';
  google.calls.push({ path, form, auth: new Headers(init?.headers).get('authorization'), body });
  if (path === 'oauth2.googleapis.com/token')
    return google.tokenStatus === 200
      ? Response.json({ access_token: `access-${google.calls.length}`, refresh_token: 'refresh-1', expires_in: 3600 })
      : Response.json({ error: 'invalid_grant' }, { status: google.tokenStatus });
  if (path === 'oauth2.googleapis.com/revoke') return Response.json({});
  if (path.endsWith('/messages/send'))
    return Response.json({ id: 'sent-1', threadId: 't-sent' }, { status: google.sendStatus });
  if (path.endsWith('/profile') && google.profileStatus !== 200)
    return Response.json({}, { status: google.profileStatus });
  if (path.endsWith('/profile')) return Response.json({ emailAddress: 'priya@gmail.example', historyId: '5' });
  if (path.endsWith('/history')) {
    const added = google.history.splice(0).map((id) => ({ message: { id } }));
    return Response.json({ history: [{ messagesAdded: added }], historyId: '6' });
  }
  if (path.endsWith('/attachments/f')) return Response.json({ data: b64('plan') });
  // Looking for a message by its ID, before sending it a second time.
  if (url.searchParams.get('q')?.startsWith('rfc822msgid:')) return Response.json({});
  if (path.endsWith('/messages')) return Response.json({ messages: google.recent.map((id) => ({ id })) });
  const message = google.mail[url.pathname.split('/').at(-1) ?? ''];
  return message ? Response.json(message) : Response.json({}, { status: 404 });
};

const SECRET = 'very-secret-client-value';
const ADS = '/connectors/google-ads-data-manager';
const config = { config: { operatingAccountId: '1234567890', qualifiedActionId: '1', currency: 'USD' } };
const mailbox = async () =>
  api.db.connectorConnection.findFirstOrThrow({
    where: { connectorKey: 'gmail', userId: await api.userId('priya') },
  });

beforeAll(async () => {
  api = await startApi();
  api.outside.fetch = fakeGoogle;
  [admin, priya, tom] = await Promise.all([api.as('admin'), api.as('priya'), api.as('tom')]);
});
beforeEach(() => {
  google.calls.length = 0;
  google.tokenStatus = 200;
  google.sendStatus = 200;
  google.profileStatus = 200;
});
afterAll(() => api.stop());

test('the demo is labelled, and contacts nobody', async () => {
  const { body } = await priya('GET', '/connectors/gmail');
  expect(body.connection.status).toBe('DEMO');
  expect((await priya('POST', '/connectors/gmail/check')).status).toBe(204);
  await priya('POST', '/connectors/gmail/sync');
  await syncConnection(api.deps, (await mailbox()).id);
  await syncConnection(api.deps, (await mailbox()).id);
  const threads = (await priya('GET', '/emails/threads?search=Demo')).body.data;
  expect(threads).toHaveLength(1);
  expect(google.calls).toEqual([]);
  expect((await mailbox()).status).toBe('DEMO');
});

test('only admins see and change settings, and secrets are never returned', async () => {
  expect((await priya('PUT', `${ADS}/config`, config)).status).toBe(403);
  const bad = await admin('PUT', `${ADS}/config`, { config: {} });
  expect(bad.body.error.details.fields).toHaveProperty('operatingAccountId');
  const saved = await admin('PUT', `${ADS}/config`, config);
  expect(saved.status).toBe(200);
  // Gmail needs nothing but the sign-in.
  expect((await admin('PUT', '/connectors/gmail/config', { config: {} })).status).toBe(400);
  const form = '/connectors/google-ads-lead-forms';
  const key = await admin('PUT', `${form}/config`, { config: {}, secrets: { googleKey: SECRET } });
  expect(key.body.connection.secretsSet).toEqual(['googleKey']);
  const seen = JSON.stringify([
    saved.body,
    key.body,
    (await admin('GET', '/connectors')).body,
    (await priya('GET', '/connectors')).body,
    await api.db.connectorConnection.findMany(),
    await api.db.auditLog.findMany({ where: { action: { startsWith: 'connector' } } }),
  ]);
  expect(seen).not.toContain(SECRET);
  const mine = (await priya('GET', ADS)).body;
  expect([mine.configFields, mine.connection.config, mine.connection.secretsSet]).toEqual([[], {}, []]);
  for (const action of ['connect', 'check', 'sync', 'disconnect'])
    expect((await priya('POST', `/connectors/google-ads-data-manager/${action}`)).status, action).toBe(403);
});

const connect = async (client: Client) => {
  const { url } = (await client('POST', '/connectors/gmail/connect')).body;
  return new URL(url).searchParams.get('state') ?? '';
};
const callback = (client: Client, query: Record<string, string>) =>
  client('GET', `/connectors/oauth/callback?${new URLSearchParams(query)}`);

test('without demo mode, connecting needs only the Google app on the server', async () => {
  const lena = await api.as('lena');
  const userId = await api.userId('lena');
  await api.db.connectorConnection.deleteMany({ where: { connectorKey: 'gmail', userId } });
  const { oauthApps } = api.deps;
  api.deps.demoMode = false;
  try {
    // Nobody has saved any settings, and the page still knows that Lena can connect.
    expect((await lena('GET', '/connectors/gmail')).body).toMatchObject({ signIn: 'ready', connection: null });
    const state = await connect(lena);
    expect(state).toBeTruthy();

    api.deps.oauthApps = {};
    expect((await lena('GET', '/connectors/gmail')).body.signIn).toBe('needs_app');
    expect((await lena('POST', '/connectors/gmail/connect')).status).toBe(400);
    expect((await callback(lena, { state, code: 'c' })).res.headers.location).toMatch(/error=1$/);
    expect(google.calls).toEqual([]);

    api.deps.oauthApps = oauthApps;
    await callback(lena, { state, code: 'c' });
    const row = await api.db.connectorConnection.findFirstOrThrow({ where: { connectorKey: 'gmail', userId } });
    expect(row.status).toBe('CONNECTED');
    expect(await api.db.connectorConnection.count({ where: { connectorKey: 'gmail', userId: null } })).toBe(0);
    // Google got the secret. Neither the row nor the connector did.
    expect(google.calls[0]?.form.get('client_secret')).toBe(SECRET);
    expect(Object.values((await openConnection(api.deps, row.id)).session.secrets)).not.toContain(SECRET);
    api.deps.oauthApps = {};
    await api.db.connectorConnection.update({ where: { id: row.id }, data: { authExpiresAt: new Date() } });
    await expect(syncConnection(api.deps, row.id)).rejects.toThrow();
  } finally {
    api.deps.oauthApps = oauthApps;
    api.deps.demoMode = true;
  }
});

test('signing in belongs to the person who started it', async () => {
  const state = await connect(priya);
  expect((await callback(tom, { state, code: 'c' })).status).toBe(403);
  expect((await callback(priya, { state: `${state.slice(0, -4)}AAAA`, code: 'c' })).status).toBe(400);
  expect((await callback(priya, { state, error: 'access_denied' })).res.headers.location).toMatch(/error=1$/);
  expect(google.calls).toEqual([]);

  const done = await callback(priya, { state, code: 'the-code' });
  expect(done.res.headers.location).toBe('/settings/integrations/gmail');
  expect(google.calls[0]?.form.get('code_verifier')).toBeTruthy();
  const row = await mailbox();
  expect([row.status, row.accountLabel]).toEqual(['CONNECTED', 'priya@gmail.example']);
  expect(row.secretsEncrypted).not.toContain('refresh-1');
  expect(await api.db.outboxEvent.count({ where: { type: 'connector.sync', entityId: row.id } })).toBeGreaterThan(0);
  // Tom still has his own demo mailbox.
  expect((await tom('GET', '/connectors/gmail')).body.connection).toMatchObject({ status: 'DEMO' });
});

test('incoming mail finds its lead, once, and only new mail makes a lead', async () => {
  const lead = (await priya('POST', '/leads', { fullName: 'Known Lead', email: 'known@example.org' })).body;
  mail('old', 'Old Stranger <old@example.org>', 'Old mail');
  mail('known', 'Known <KNOWN@example.org>', 'About the offer', { file: true });
  google.recent = ['old', 'known'];
  await api.db.workspace.updateMany({ data: { createLeadFromEmail: true } });
  const { id } = await mailbox();
  await syncConnection(api.deps, id);

  const threads = (await priya('GET', `/emails/threads?leadId=${lead.id}`)).body.data;
  expect(threads).toMatchObject([{ subject: 'About the offer', isRead: false, hasAttachments: true }]);
  const file = (await priya('GET', `/emails/threads/${threads[0].id}`)).body.messages[0].attachments[0];
  expect((await priya('GET', `/attachments/${file.id}/download`)).res.body).toBe('plan');
  // Mail from before connecting is history, not a new enquiry.
  expect(await api.db.lead.count({ where: { emailNormalized: 'old@example.org' } })).toBe(0);

  mail('new', 'New Person <new@example.org>', 'Can you help?');
  mail('news', 'Shop <news@example.org>', 'Sale', { headers: { 'List-Unsubscribe': '<https://x>' } });
  mail('again', 'Known <known@example.org>', 'Second question');
  google.history = ['new', 'news', 'again', 'known'];
  await syncConnection(api.deps, id);
  google.history = ['new', 'again'];
  expect((await syncConnection(api.deps, id)).saved).toBe(0);

  const created = await api.db.lead.findMany({
    where: { emailNormalized: { in: ['new@example.org', 'news@example.org'] } },
    include: { source: true },
  });
  expect(created).toMatchObject([
    { fullName: 'New Person', ownerId: await api.userId('priya'), source: { key: 'email' } },
  ]);
  expect(await api.db.emailMessage.count({ where: { subject: 'Second question' } })).toBe(1);
  expect(await api.db.notification.count({ where: { type: 'email.received', body: 'Second question' } })).toBe(1);
  // A colleague cannot read the mailbox.
  expect((await tom('GET', '/emails/threads?search=Sale')).body.data).toEqual([]);
  expect((await mailbox()).status).toBe('CONNECTED');
});

test('mail from a colleague’s lead stays private, and makes no second lead', async () => {
  const lead = (await tom('POST', '/leads', { fullName: 'Tom Lead', email: 'toms@example.org' })).body;
  mail('toms', 'Toms <toms@example.org>', 'For Priya only');
  google.history = ['toms'];
  await syncConnection(api.deps, (await mailbox()).id);
  expect((await tom('GET', `/emails/threads?leadId=${lead.id}`)).body.data).toEqual([]);
  expect((await priya('GET', '/emails/threads?search=For Priya only')).body.data).toMatchObject([{ lead: null }]);
  expect(await api.db.lead.count({ where: { emailNormalized: 'toms@example.org' } })).toBe(1);
});

const queue = async (subject: string) => {
  const input = { to: ['someone@example.org'], subject, body: 'Text', send: true };
  const { status, body } = await priya('POST', '/emails', input);
  expect(status, JSON.stringify(body)).toBe(202);
  return api.db.emailMessage.findFirstOrThrow({ where: { subject } });
};
const again = (id: string) => api.db.emailMessage.findUniqueOrThrow({ where: { id } });

test('sending: delivered once, retried when Google is busy, refused with a reason', async () => {
  const message = await queue('First');
  google.sendStatus = 503;
  await expect(sendQueuedEmail(api.deps, message.id, 1, false)).rejects.toThrow();
  expect((await again(message.id)).status).toBe('QUEUED');
  google.sendStatus = 200;
  await sendQueuedEmail(api.deps, message.id, 2, false);
  expect(await again(message.id)).toMatchObject({ status: 'SENT', providerMessageId: 'sent-1' });
  google.calls.length = 0;
  await sendQueuedEmail(api.deps, message.id, 3, false);
  expect(google.calls).toEqual([]);

  const refused = await queue('Refused');
  google.sendStatus = 400;
  await sendQueuedEmail(api.deps, refused.id, 1, false);
  expect(await again(refused.id)).toMatchObject({ status: 'FAILED' });
  expect((await again(refused.id)).error).toBeTruthy();
  expect(await api.db.notification.count({ where: { type: 'email.failed' } })).toBe(1);
});

test('access is renewed before it expires, and a withdrawn one is reported', async () => {
  const { id } = await mailbox();
  await api.db.connectorConnection.update({ where: { id }, data: { authExpiresAt: new Date() } });
  await syncConnection(api.deps, id);
  expect(google.calls[0]?.form.get('grant_type')).toBe('refresh_token');
  expect(google.calls[1]?.auth).toMatch(/^Bearer access-/);

  await api.db.connectorConnection.update({ where: { id }, data: { authExpiresAt: new Date() } });
  google.tokenStatus = 400;
  await expect(syncConnection(api.deps, id)).rejects.toThrow();
  const { body } = await priya('GET', '/connectors/gmail');
  expect(body.connection).toMatchObject({ status: 'ERROR', lastError: expect.stringMatching(/Connect again/) });
  // The same problem again is not logged again.
  await expect(syncConnection(api.deps, id)).rejects.toThrow();
  expect(await api.db.auditLog.findMany({ where: { action: 'error.connection_failed', entityId: id } })).toMatchObject([
    { changes: { connector: 'gmail', message: expect.stringMatching(/Connect again/) } },
  ]);
  const check = await priya('POST', '/connectors/gmail/check');
  expect([check.status, check.body.error.code]).toEqual([502, 'UPSTREAM']);
  google.tokenStatus = 200;
  expect((await priya('POST', '/connectors/gmail/check')).status).toBe(204);
  expect((await mailbox()).status).toBe('CONNECTED');
});

test('disconnecting erases the access and tells Google', async () => {
  expect((await priya('POST', '/connectors/gmail/disconnect')).status).toBe(204);
  expect(google.calls.map((c) => c.path)).toEqual(['oauth2.googleapis.com/revoke']);
  expect(await mailbox()).toMatchObject({ status: 'DISCONNECTED', secretsEncrypted: null });
  expect((await priya('POST', '/emails', { to: ['a@example.org'], subject: 'x', body: 'y', send: true })).status).toBe(
    400,
  );
  // The person can connect again without an admin.
  expect((await priya('GET', '/connectors/gmail')).body.signIn).toBe('ready');
});

test('disconnecting a mailbox removes its emails everywhere, and nothing else', async () => {
  const lead = (await priya('POST', '/leads', { fullName: 'Both', email: 'both@example.org' })).body;
  await callback(priya, { state: await connect(priya), code: 'c' });
  const { id } = await mailbox();
  google.recent = [];
  await syncConnection(api.deps, id);
  mail('both', 'Both <both@example.org>', 'To be removed', { file: true });
  mail('older', 'Both <both@example.org>', 'Older line');
  mail('fresh', 'Fresh <fresh@example.org>', 'Makes a lead');
  google.history = ['both', 'older', 'fresh'];
  await syncConnection(api.deps, id);
  // Lines from before they named their email.
  const old = await api.db.emailMessage.findFirstOrThrow({ where: { subject: 'Older line' } });
  await api.db.activity.updateMany({
    where: { data: { path: ['refId'], equals: old.id } },
    data: { data: { detail: 'Older line' } },
  });
  // The same email, at the same moment, in a colleague's mailbox.
  const removed = await api.db.emailMessage.findFirstOrThrow({
    where: { subject: 'To be removed' },
    include: { attachments: true },
  });
  const other = await api.db.connectorConnection.findFirstOrThrow({
    where: { connectorKey: 'gmail', userId: await api.userId('tom') },
  });
  const kept = await api.db.emailThread.create({
    data: {
      connectionId: other.id,
      subject: 'To be removed',
      leadId: lead.id,
      messages: {
        create: {
          direction: 'INBOUND',
          status: 'RECEIVED',
          fromAddress: 'both@example.org',
          subject: 'To be removed',
          sentAt: removed.sentAt,
        },
      },
    },
    include: { messages: true },
  });
  const keptLine = { detail: 'To be removed', refId: kept.messages[0]?.id ?? '' };
  await api.db.activity.create({
    data: {
      type: 'email.received',
      summary: 'received an email',
      leadId: lead.id,
      occurredAt: removed.sentAt ?? undefined,
      data: keptLine,
    },
  });
  await priya('POST', '/notes', { leadId: lead.id, body: 'A note stays' });

  const lines = () =>
    api.db.activity.findMany({ where: { leadId: lead.id, type: { startsWith: 'email.' } }, select: { data: true } });
  const told = () => api.db.notification.count({ where: { type: 'email.received', link: `/leads/${lead.id}` } });
  const files = async () => {
    const all: string[] = [];
    for await (const keys of api.deps.files.olderThan(new Date(Date.now() + 60_000))) all.push(...keys);
    return all;
  };
  const fileKey = removed.attachments[0]?.storageKey;
  expect(await lines()).toHaveLength(3);
  expect(await told()).toBe(2);
  expect(await files()).toContain(fileKey);
  const count = await api.db.emailMessage.count({ where: { thread: { connectionId: id } } });
  expect((await priya('GET', '/connectors/gmail')).body.connection.storedEmails).toBe(count);

  expect((await priya('POST', '/connectors/gmail/disconnect')).status).toBe(204);
  expect(await api.db.emailThread.count({ where: { connectionId: id } })).toBe(0);
  expect(await api.db.emailMessage.findUnique({ where: { id: removed.id } })).toBeNull();
  expect(await api.db.attachment.count({ where: { storageKey: fileKey } })).toBe(0);
  expect(await files()).not.toContain(fileKey);
  expect(await lines()).toEqual([{ data: keptLine }]);
  expect(await told()).toBe(0);
  expect(await api.db.emailThread.count({ where: { id: kept.id } })).toBe(1);
  expect(await api.db.note.count({ where: { leadId: lead.id } })).toBe(1);
  expect(await api.db.lead.count({ where: { emailNormalized: 'fresh@example.org' } })).toBe(1);
  expect(await mailbox()).toMatchObject({ status: 'DISCONNECTED', syncCursor: null });
  expect((await priya('GET', '/connectors/gmail')).body.connection.storedEmails).toBe(0);
  const log = await api.db.auditLog.findFirst({
    where: { action: 'connector.emails_removed', entityId: id },
    orderBy: { createdAt: 'desc' },
  });
  expect(log?.changes).toEqual({ connector: 'gmail', count });
});

test('mail left by an earlier disconnect can still be removed, once', async () => {
  const lead = (await priya('POST', '/leads', { fullName: 'Left', email: 'left@example.org' })).body;
  await callback(priya, { state: await connect(priya), code: 'c' });
  const { id } = await mailbox();
  mail('left', 'Left <left@example.org>', 'Left behind', { file: true });
  google.recent = ['left'];
  await syncConnection(api.deps, id);
  // As an older version left it: no access, a line that does not name its email, and all the mail.
  await api.db.activity.updateMany({
    where: { leadId: lead.id, type: 'email.received' },
    data: { data: { detail: 'Left behind' } },
  });
  await api.db.connectorConnection.update({ where: { id }, data: { status: 'DISCONNECTED', secretsEncrypted: null } });
  const ended = () => api.db.auditLog.count({ where: { action: 'connector.disconnected', entityId: id } });
  const before = await ended();
  expect((await priya('GET', '/connectors/gmail')).body.connection).toMatchObject({
    status: 'DISCONNECTED',
    storedEmails: 1,
  });
  google.calls.length = 0;
  for (let i = 0; i < 2; i++) expect((await priya('POST', '/connectors/gmail/disconnect')).status).toBe(204);
  expect(google.calls).toEqual([]);
  expect(await ended()).toBe(before);
  expect(await api.db.emailThread.count({ where: { connectionId: id } })).toBe(0);
  expect(await api.db.activity.count({ where: { leadId: lead.id, type: 'email.received' } })).toBe(0);
  expect((await priya('GET', '/connectors/gmail')).body.connection.storedEmails).toBe(0);
});

test('a sync that is still reading saves nothing after disconnecting', async () => {
  await callback(priya, { state: await connect(priya), code: 'c' });
  const { id } = await mailbox();
  google.recent = [];
  await syncConnection(api.deps, id);
  mail('late', 'Late <late@example.org>', 'Too late', { file: true });
  google.history = ['late'];
  const { http } = api.deps;
  // The mailbox is disconnected while the file of the email is on its way.
  api.deps.http = async (input, init) => {
    if (String(input).includes('/attachments/')) await priya('POST', '/connectors/gmail/disconnect');
    return http(input, init);
  };
  try {
    expect((await syncConnection(api.deps, id)).saved).toBe(0);
  } finally {
    api.deps.http = http;
  }
  expect(await api.db.emailThread.count({ where: { connectionId: id } })).toBe(0);
  expect(await api.db.lead.count({ where: { emailNormalized: 'late@example.org' } })).toBe(0);
  expect((await mailbox()).status).toBe('DISCONNECTED');
});

test('mail with only a contact stays off the timeline others see', async () => {
  const contact = (await tom('POST', '/contacts', { fullName: 'Shared Contact', email: 'shared@example.org' })).body;
  await callback(priya, { state: await connect(priya), code: 'c' });
  mail('shared', 'Shared <shared@example.org>', 'Quiet subject');
  google.recent = ['shared'];
  await api.db.connectorConnection.updateMany({ data: { syncCursor: null } });
  await syncConnection(api.deps, (await mailbox()).id);
  const timeline = async (client: Client) =>
    JSON.stringify((await client('GET', `/activities?contactId=${contact.id}`)).body);
  expect(await timeline(priya)).toContain('Quiet subject');
  expect(await timeline(tom)).not.toContain('Quiet subject');
  expect(await timeline(admin)).not.toContain('Quiet subject');
});

test('a shared mailbox: colleagues answer in it by name, and its other mail stays private', async () => {
  const share = (client: Client, isShared: boolean) => client('PUT', '/connectors/gmail/shared', { isShared });
  expect((await share(priya, true)).status).toBe(403);
  await callback(admin, { state: await connect(admin), code: 'c' });
  const [adminId, tomId] = await Promise.all([api.userId('admin'), api.userId('tom')]);
  const row = { connectorKey: 'gmail', userId: adminId };
  await tom('POST', '/connectors/gmail/disconnect');
  const send = (subject: string, threadId?: string, isSent = true) =>
    tom('POST', '/emails', { to: ['client@example.org'], subject, body: 'Text', send: isSent, threadId });
  expect((await send('Too early')).status).toBe(400);
  expect((await share(admin, true)).status).toBe(204);
  expect((await tom('GET', '/connectors/gmail')).body.teamMailbox).toBe('priya@gmail.example');
  // The database refuses a second one, whatever the code does.
  await expect(
    api.db.connectorConnection.updateMany({ where: { connectorKey: 'gmail' }, data: { isShared: true } }),
  ).rejects.toThrow();

  const lead = (await tom('POST', '/leads', { fullName: 'Client', email: 'client@example.org' })).body;
  mail('client', 'Client <client@example.org>', 'Team question');
  mail('bank', 'Bank <bank@example.org>', 'Bank statement', { headers: { 'List-Unsubscribe': '<https://x>' } });
  mail('walkin', 'Walk In <walkin@example.org>', 'First contact');
  const { id } = await api.db.connectorConnection.findFirstOrThrow({ where: row });
  google.recent = [];
  await syncConnection(api.deps, id);
  google.history = ['client', 'bank', 'walkin'];
  await syncConnection(api.deps, id);
  // Nobody in particular was written to, so nobody is assigned.
  expect(await api.db.lead.findFirst({ where: { emailNormalized: 'walkin@example.org' } })).toMatchObject({
    ownerId: null,
  });
  const inbox = (await tom('GET', '/emails/threads?folder=inbox')).body.data;
  expect(inbox.map((t: { subject: string }) => t.subject)).toContain('Team question');
  expect(JSON.stringify(inbox)).not.toContain('Bank statement');
  const bank = await api.db.emailThread.findFirstOrThrow({ where: { subject: 'Bank statement' } });
  expect((await tom('GET', `/emails/threads/${bank.id}`)).status).toBe(404);

  // Adding a lead with that address does not open what was private before.
  await tom('POST', '/leads', { fullName: 'Bank', email: 'bank@example.org' });
  mail('bank2', 'Bank <bank@example.org>', 'Next statement', { headers: { 'List-Unsubscribe': '<https://x>' } });
  Object.assign(google.mail.bank2 ?? {}, { threadId: 't-bank' });
  google.history = ['bank2'];
  await syncConnection(api.deps, id);
  expect((await tom('GET', `/emails/threads/${bank.id}`)).status).toBe(404);

  const thread = inbox.find((t: { subject: string }) => t.subject === 'Team question');
  // A draft in the shared conversation is its writer's alone.
  expect((await send('Half an answer', thread.id, false)).status).toBe(202);
  expect((await tom('GET', '/emails/threads?folder=drafts')).body.data).toHaveLength(1);
  expect(JSON.stringify((await admin('GET', `/emails/threads/${thread.id}`)).body)).not.toContain('Half an answer');
  expect(JSON.stringify((await admin('GET', '/emails/threads?folder=drafts')).body)).not.toContain('Team question');

  expect((await send('Re: Team question', thread.id)).body.threadId).toBe(thread.id);
  const message = await api.db.emailMessage.findFirstOrThrow({ where: { subject: 'Re: Team question' } });
  google.calls.length = 0;
  await sendQueuedEmail(api.deps, message.id, 1, false);
  expect((await again(message.id)).status).toBe('SENT');
  const { body } = google.calls.find((c) => c.path.endsWith('/messages/send')) ?? { body: '' };
  expect(body).toContain('"threadId":"t-client"');
  expect(body).toContain('<client@x>');
  expect(body).toMatch(/From: .*Tom.*<priya@gmail\.example>/i);
  expect((await tom('GET', `/leads/${lead.id}`)).body.lastChange.by.id).toBe(tomId);

  // Mail already waiting is not sent once the owner stops sharing.
  await send('Waiting', thread.id);
  const waiting = await api.db.emailMessage.findFirstOrThrow({ where: { subject: 'Waiting' } });
  expect((await share(admin, false)).status).toBe(204);
  expect((await send('Too late')).status).toBe(400);
  // Not from the writer's own mailbox either.
  await tom('POST', '/connectors/gmail/connect');
  const own = await api.db.connectorConnection.updateMany({
    where: { connectorKey: 'gmail', userId: tomId },
    data: { status: 'DEMO', accountLabel: 'tom@example.org' },
  });
  expect(own.count).toBe(1);
  await sendQueuedEmail(api.deps, waiting.id, 1, false);
  expect(await again(waiting.id)).toMatchObject({
    status: 'FAILED',
    error: expect.stringMatching(/no longer be used/),
  });

  // Another account behind the same connection is not shared by itself.
  await share(admin, true);
  await api.db.connectorConnection.update({ where: { id }, data: { accountLabel: 'someone-else@example.org' } });
  expect((await admin('POST', '/connectors/gmail/check')).status).toBe(204);
  expect((await admin('GET', '/connectors/gmail')).body.connection.isShared).toBe(false);
  await share(admin, true);
  await api.db.connectorConnection.update({ where: { id }, data: { accountLabel: 'someone-else@example.org' } });
  await callback(admin, { state: await connect(admin), code: 'c' });
  expect((await admin('GET', '/connectors/gmail')).body.connection.isShared).toBe(false);

  // Google lets someone in but does not say who: the old address is forgotten, and nothing is sent or shared.
  google.profileStatus = 403;
  await callback(admin, { state: await connect(admin), code: 'c' });
  expect(await api.db.connectorConnection.findFirst({ where: row })).toMatchObject({ accountLabel: null });
  await api.db.connectorConnection.updateMany({ where: row, data: { status: 'CONNECTED' } });
  expect((await share(admin, true)).status).toBe(409);
  const unknown = { to: ['client@example.org'], subject: 'Whose?', body: 'Text', send: true };
  expect((await admin('POST', '/emails', unknown)).status).toBe(400);
  google.profileStatus = 200;
  expect((await admin('POST', '/connectors/gmail/check')).status).toBe(204);
  const log = await api.db.auditLog.findMany({ where: { entityId: id, action: { contains: 'shared' } } });
  expect(new Set(log.map((l) => l.action))).toEqual(new Set(['connector.shared', 'connector.unshared']));
});

test('turning an account off ends access to its mailbox', async () => {
  await callback(priya, { state: await connect(priya), code: 'c' });
  const { id } = await mailbox();
  mail('stays', 'Stays <stays@example.org>', 'Stays with the team');
  google.history = ['stays'];
  await syncConnection(api.deps, id);
  google.calls.length = 0;
  expect((await admin('PATCH', `/users/${await api.userId('priya')}`, { status: 'DISABLED' })).status).toBe(200);
  expect(await mailbox()).toMatchObject({ status: 'DISCONNECTED', secretsEncrypted: null });
  expect(google.calls.map((c) => c.path)).toEqual(['oauth2.googleapis.com/revoke']);
  // Unlike disconnecting, this keeps the emails.
  expect(await api.db.emailThread.count({ where: { connectionId: id, subject: 'Stays with the team' } })).toBe(1);
  // Even if a row were left behind, nothing opens it.
  await api.db.connectorConnection.update({ where: { id }, data: { status: 'CONNECTED' } });
  await expect(syncConnection(api.deps, id)).rejects.toThrow(/turned off/);
});

test('an account can be turned off even when its saved access cannot be read', async () => {
  const userId = await api.userId('tom');
  await api.db.connectorConnection.updateMany({
    where: { userId },
    data: { status: 'CONNECTED', secretsEncrypted: 'damaged' },
  });
  expect((await admin('PATCH', `/users/${userId}`, { status: 'DISABLED' })).status).toBe(200);
  expect(await api.db.connectorConnection.findFirst({ where: { userId } })).toMatchObject({
    status: 'DISCONNECTED',
    secretsEncrypted: null,
  });
  expect((await tom('GET', '/leads')).status).toBe(401);
});
