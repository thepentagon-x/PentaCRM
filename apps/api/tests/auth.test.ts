import { afterAll, beforeAll, expect, test } from 'vitest';
import { PASSWORD, startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
beforeAll(async () => {
  api = await startApi();
  admin = await api.as('admin');
});
afterAll(() => api.stop());
const tokenIn = (link: string) => new URL(link).searchParams.get('token') ?? '';

test('signing in sets a safe cookie, and only its hash is stored', async () => {
  const { res, body } = await api.send({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email: 'PRIYA@pentacrm.example.com', password: PASSWORD },
  });
  const cookie = res.cookies[0];
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
  expect(JSON.stringify(body)).not.toContain(cookie?.value);
  expect(await api.db.session.count({ where: { tokenHash: cookie?.value } })).toBe(0);
  const me = await api.clientFor(`${cookie?.name}=${cookie?.value}`)('GET', '/auth/me');
  expect(me.body).toMatchObject({ name: 'Priya Nair', role: { key: 'sales' } });
});

test('people keep their own colors, and only real colors are accepted', async () => {
  const priya = await api.as('priya');
  const { appearance } = (await priya('GET', '/auth/me')).body;
  expect(appearance).toMatchObject({ mode: 'light', primary: { color: '#2383e2', isMono: false } });
  const dark = { ...appearance, mode: 'dark', secondary: { color: '#d64045', isMono: true } };
  expect((await priya('PATCH', '/auth/me', { appearance: dark })).body.appearance).toEqual(dark);
  expect((await priya('GET', '/auth/me')).body.appearance).toEqual(dark);
  expect((await admin('GET', '/auth/me')).body.appearance).toEqual(appearance);
  // The value ends up in a style on every page.
  for (const color of ['red', '#fff', 'url(//example.com)', '#123456;x:y'])
    expect(
      (await priya('PATCH', '/auth/me', { appearance: { ...dark, primary: { color, isMono: false } } })).status,
    ).toBe(400);
  expect((await priya('GET', '/auth/me')).body.appearance).toEqual(dark);
});

test('a wrong password and an unknown address get the same answer', async () => {
  const attempt = (email: string) =>
    api.send({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: 'wrong-password' } });
  const [wrong, unknown] = await Promise.all([
    attempt('tom@pentacrm.example.com'),
    attempt('nobody@pentacrm.example.com'),
  ]);
  expect(wrong.status).toBe(401);
  expect(unknown.status).toBe(401);
  expect(unknown.body.error.message).toBe(wrong.body.error.message);
  const audit = await api.db.auditLog.findMany({ where: { action: 'auth.login_failed' } });
  expect(audit.map((a) => a.entityId).sort()).toEqual([await api.userId('tom'), null]);
  expect(JSON.stringify(audit)).not.toContain('@');
});

test('guessing one account is stopped, even from many addresses', async () => {
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const { status } = await api.send({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: `10.0.0.${i}`,
      payload: { email: 'marcus@pentacrm.example.com', password: 'wrong-password' },
    });
    statuses.push(status);
  }
  expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(statuses[10]).toBe(429);
});

test('requests without a session, the header or the right origin are refused', async () => {
  expect((await api.send({ method: 'GET', url: '/api/v1/leads' })).status).toBe(401);
  expect((await api.send({ method: 'GET', url: '/api/docs/json' })).status).toBe(401);
  const post = (headers: Record<string, string>) =>
    api.app.inject({ method: 'POST', url: '/api/v1/notifications/read', payload: {}, headers });
  expect((await post({ cookie: admin.cookie })).statusCode).toBe(403);
  expect((await post({ cookie: admin.cookie, 'x-pentacrm': '1', origin: 'https://evil.example' })).statusCode).toBe(
    403,
  );
  expect((await post({ cookie: admin.cookie, 'x-pentacrm': '1', origin: 'http://localhost:3100' })).statusCode).toBe(
    204,
  );
});

test('signing out ends the session', async () => {
  const lena = await api.as('lena');
  expect((await lena('POST', '/auth/logout')).status).toBe(200);
  expect((await lena('GET', '/auth/me')).status).toBe(401);
  // Nobody is signed in any more, so the second time there is nothing to log.
  await lena('POST', '/auth/logout');
  const id = await api.userId('lena');
  expect(await api.db.auditLog.findMany({ where: { action: 'auth.logout' } })).toMatchObject([
    { actorId: id, entityId: id },
  ]);
});

test('a password reset works once, ends other sessions and says nothing about unknown addresses', async () => {
  const lena = await api.as('lena');
  const ask = (email: string) => api.send({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email } });
  const [known, unknown] = [await ask('lena@pentacrm.example.com'), await ask('nobody@pentacrm.example.com')];
  expect(unknown.body).toEqual(known.body);
  expect(api.mails).toHaveLength(1);
  const token = tokenIn(/https?:\S+/.exec(api.mails[0]?.text ?? '')?.[0] ?? '');
  const set = (password: string) =>
    api.send({ method: 'POST', url: '/api/v1/auth/set-password', payload: { token, password } });
  expect((await set('short')).body.error.details.fields.password).toBeTruthy();
  const done = await Promise.all([set('A-brand-new-password-1'), set('A-brand-new-password-2')]);
  expect(done.map((d) => d.status).sort()).toEqual([200, 400]);
  expect(done.find((d) => d.status === 200)?.res.cookies).toHaveLength(1);
  expect((await lena('GET', '/auth/me')).status).toBe(401);
});

test('without a mail server, admins are told and no link is made', async () => {
  api.mail.enabled = false;
  const before = api.mails.length;
  for (let i = 0; i < 2; i++)
    await api.send({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: { email: 'tom@pentacrm.example.com' },
    });
  api.mail.enabled = true;
  expect(api.mails).toHaveLength(before);
  expect(await api.db.notification.count({ where: { type: 'user.reset_requested' } })).toBe(1);
  expect(await api.db.userToken.count({ where: { userId: await api.userId('tom') } })).toBe(0);
});

test('changing a password needs the current one and keeps only this session', async () => {
  const [here, elsewhere] = [await api.as('tom'), await api.as('tom')];
  const change = (currentPassword: string) =>
    here('POST', '/auth/change-password', { currentPassword, newPassword: 'Another-password-2026' });
  expect((await change('not-it')).status).toBe(400);
  expect((await change(PASSWORD)).status).toBe(200);
  expect((await here('GET', '/auth/me')).status).toBe(200);
  expect((await elsewhere('GET', '/auth/me')).status).toBe(401);
});

test('an invitation creates an account that starts when the password is chosen', async () => {
  const roles = (await admin('GET', '/roles')).body.data;
  const roleId = roles.find((r: { key: string }) => r.key === 'sales').id;
  const invited = await admin('POST', '/users', { name: 'New Person', email: 'new@example.com', roleId });
  expect(invited.status).toBe(201);
  expect(invited.body.user.status).toBe('INVITED');
  const again = await admin('POST', '/users', { name: 'New Person', email: 'NEW@example.com', roleId });
  expect(again.status).toBe(409);
  const menu = async () => (await admin('GET', '/lookups')).body.users.map((u: { name: string }) => u.name);
  expect(await menu()).not.toContain('New Person');
  const { status } = await api.send({
    method: 'POST',
    url: '/api/v1/auth/set-password',
    payload: { token: tokenIn(invited.body.link), password: PASSWORD },
  });
  expect(status).toBe(200);
  expect(await menu()).toContain('New Person');
  expect((await (await api.signIn('new@example.com'))('GET', '/auth/me')).body.name).toBe('New Person');
});

test('people without the permission cannot manage accounts or roles', async () => {
  const manager = await api.as('manager');
  for (const [method, url] of [
    ['GET', '/users'],
    ['GET', '/roles'],
    ['GET', '/audit'],
  ] as const)
    expect((await manager(method, url)).status, url).toBe(403);
  const id = await api.userId('priya');
  expect((await manager('PATCH', `/users/${id}`, { status: 'DISABLED' })).status).toBe(403);
  expect((await manager('POST', `/users/${id}/link`)).status).toBe(403);
});

test('nobody can give away or take over more access than they have', async () => {
  const roles = (await admin('GET', '/roles')).body.data as { id: string; key: string }[];
  const adminRole = roles.find((r) => r.key === 'admin')?.id;
  const helpdesk = await admin('POST', '/roles', { name: 'Helpdesk', permissions: ['users.manage', 'roles.manage'] });
  expect(helpdesk.status).toBe(201);
  await admin('PATCH', `/users/${await api.userId('manager')}`, { roleId: helpdesk.body.id });
  const desk = await api.as('manager');
  const adminId = await api.userId('admin');
  expect((await desk('POST', '/users', { name: 'X', email: 'x@example.com', roleId: adminRole })).status).toBe(403);
  expect((await desk('POST', `/users/${adminId}/link`)).status).toBe(403);
  expect((await desk('POST', '/roles', { name: 'Sneaky', permissions: ['connectors.manage'] })).status).toBe(403);
  expect(
    (await desk('PATCH', `/roles/${helpdesk.body.id}`, { name: 'Helpdesk', permissions: ['users.manage'] })).status,
  ).toBe(409);
});

test('the workspace always keeps an active admin', async () => {
  const roles = (await admin('GET', '/roles')).body.data as { id: string; key: string }[];
  const role = (key: string) => roles.find((r) => r.key === key)?.id;
  const adminId = await api.userId('admin');
  const priyaId = await api.userId('priya');
  expect((await admin('PATCH', `/users/${adminId}`, { status: 'DISABLED' })).status).toBe(409);
  await admin('PATCH', `/users/${priyaId}`, { roleId: role('admin') });
  const priya = await api.as('priya');
  // Each removes the other at the same moment. One must stay.
  await Promise.all([
    admin('PATCH', `/users/${priyaId}`, { roleId: role('sales') }),
    priya('PATCH', `/users/${adminId}`, { roleId: role('sales') }),
  ]);
  expect(await api.db.user.count({ where: { status: 'ACTIVE', role: { key: 'admin' } } })).toBe(1);
});

test('turning an account off ends its sessions at once', async () => {
  const boss = await api.db.user.findFirstOrThrow({ where: { role: { key: 'admin' } } });
  const client = await api.signIn(boss.email);
  const person = await api.signIn('new@example.com');
  const { id } = await api.db.user.findUniqueOrThrow({ where: { email: 'new@example.com' } });
  expect((await client('PATCH', `/users/${id}`, { status: 'DISABLED' })).status).toBe(200);
  expect((await person('GET', '/auth/me')).status).toBe(401);
  await expect(api.signIn('new@example.com')).rejects.toThrow('401');
});
