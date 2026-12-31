import { hashPassword, hashToken, newToken, verifyPassword } from '@pentacrm/auth';
import * as contracts from '@pentacrm/contracts';
import type * as c from '@pentacrm/contracts';
import type { Tx, UserTokenPurpose } from '@pentacrm/database';
import {
  ALL_PERMISSIONS,
  DomainError,
  SYSTEM_ACTOR,
  invalid,
  normalizeEmail,
  normalizePhone,
  notFound,
  type Actor,
  type Permission,
} from '@pentacrm/domain';
import { changeReference } from './cache';
import { addAudit, changedFields, notify, requireUser, settingsOf, type Ctx, type Deps } from './context';

const HOUR = 3_600_000;
const LINK_HOURS: Record<UserTokenPurpose, number> = { INVITE: 7 * 24, PASSWORD_RESET: 1 };

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
  ttlHours: number;
}
export interface NewSession {
  token: string;
  expiresAt: Date;
}

const known = new Set<string>(ALL_PERMISSIONS);
/** Ignores permissions that a later or earlier version of the product does not know. */
const asPermissions = (list: string[]) => new Set(list.filter((p): p is Permission => known.has(p)));

async function startSession(tx: Tx, userId: string, meta: SessionMeta): Promise<NewSession> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + meta.ttlHours * HOUR);
  await tx.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300),
    },
  });
  await tx.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  return { token, expiresAt };
}

/** One message for every failure, so it never says which addresses have accounts. */
const refused = () => new DomainError('UNAUTHENTICATED', 'The email or password is not correct');

export async function login(deps: Deps, input: { email: string; password: string }, meta: SessionMeta) {
  const email = normalizeEmail(input.email);
  const user = email ? await deps.db.user.findUnique({ where: { email } }) : null;
  const ok = await verifyPassword(user?.passwordHash, input.password);
  const ctx = (actor: Actor): Ctx => ({ ...deps, actor, ip: meta.ip, requestId: meta.requestId });
  if (!ok || user?.status !== 'ACTIVE') {
    // Without the address that was typed, which may be a mistyped password or belong to a stranger.
    await addAudit(deps.db, ctx(SYSTEM_ACTOR), 'auth.login_failed', user?.id ?? null);
    throw refused();
  }
  return deps.db.$transaction(async (tx) => {
    const session = await startSession(tx, user.id, meta);
    await addAudit(tx, ctx({ userId: user.id, name: user.name, permissions: new Set() }), 'auth.login', user.id);
    return session;
  });
}

/** The signed-in person, or null. Read on every request, so a disabled account or changed role applies at once. */
export async function actorForToken(deps: Deps, token: string): Promise<Actor | null> {
  const session = await deps.db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { role: { select: { permissions: true } } } } },
  });
  if (!session || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') return null;
  if (Date.now() - session.lastSeenAt.getTime() > HOUR)
    await deps.db.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  return {
    userId: session.user.id,
    name: session.user.name,
    permissions: asPermissions(session.user.role.permissions),
  };
}

/** Someone's current access, for work that runs later on their behalf. Null when the account is off. */
export async function actorForUser(deps: Deps, userId: string): Promise<Actor | null> {
  const user = await deps.db.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, include: { role: true } });
  return user && { userId: user.id, name: user.name, permissions: asPermissions(user.role.permissions) };
}

export async function logout(deps: Deps, token: string, meta: Pick<SessionMeta, 'ip' | 'requestId'>): Promise<void> {
  const tokenHash = hashToken(token);
  await deps.db.$transaction(async (tx) => {
    const session = await tx.session.findUnique({ where: { tokenHash }, include: { user: true } });
    const { count } = await tx.session.deleteMany({ where: { tokenHash } });
    if (!session || count === 0) return;
    const { id, name } = session.user;
    const actor: Actor = { userId: id, name, permissions: new Set() };
    await addAudit(tx, { ...deps, ...meta, actor }, 'auth.logout', id);
  });
}

export async function getMe(ctx: Ctx): Promise<c.Me> {
  const user = await ctx.db.user.findUniqueOrThrow({ where: { id: requireUser(ctx) }, include: { role: true } });
  const { name, defaultCurrency, defaultCountry, timezone } = await settingsOf(ctx.db);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    automatedEmail: user.automatedEmail,
    // Falls back to the standard look, also if an older version saved another shape.
    appearance: contracts.appearance.catch(contracts.DEFAULT_APPEARANCE).parse(user.appearance),
    role: { id: user.role.id, key: user.role.key, name: user.role.name },
    permissions: [...ctx.actor.permissions],
    workspace: { name, defaultCurrency, defaultCountry, timezone, demoMode: ctx.demoMode },
  };
}

/** Creates a one-time link. Earlier links for the same person stop working. */
export async function createLink(
  tx: Tx,
  deps: Deps,
  userId: string,
  purpose: UserTokenPurpose,
): Promise<{ link: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + LINK_HOURS[purpose] * HOUR);
  await tx.userToken.deleteMany({ where: { userId } });
  await tx.userToken.create({ data: { userId, purpose, tokenHash: hashToken(token), expiresAt } });
  return { link: `${deps.webOrigin}/set-password?token=${token}`, expiresAt };
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Returns the email to send, or null. The caller answers the same way in both cases. Without a mail
 * server, admins are told instead and can create a link from the Users screen.
 */
export async function requestPasswordReset(ctx: Ctx, email: string, canSendMail: boolean): Promise<Mail | null> {
  const address = normalizeEmail(email);
  const user = address ? await ctx.db.user.findFirst({ where: { email: address, status: 'ACTIVE' } }) : null;
  if (!user) return null;
  return ctx.db.$transaction(async (tx) => {
    await addAudit(tx, ctx, 'auth.reset_requested', user.id);
    if (!canSendMail) {
      const admins = await tx.user.findMany({
        where: { status: 'ACTIVE', role: { key: 'admin' } },
        select: { id: true },
      });
      await notify(
        tx,
        ctx,
        admins.map((a) => a.id),
        {
          type: 'user.reset_requested',
          title: `${user.name} needs a link to choose a new password`,
          link: '/settings/users',
          // At most one a day for each person, however often the form is sent.
          dedupeKey: `reset:${user.id}:${new Date().toISOString().slice(0, 10)}`,
        },
      );
      return null;
    }
    const { name } = await settingsOf(tx);
    const { link } = await createLink(tx, ctx, user.id, 'PASSWORD_RESET');
    return {
      to: user.email,
      subject: `Choose a new ${name} password`,
      text: `Hello ${user.name},\n\nOpen this link to choose a new password. It works once, for one hour.\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
    };
  });
}

/** Finishes an invitation or a reset, ends every other session and signs the person in. */
export async function setPassword(ctx: Ctx, input: { token: string; password: string }, meta: SessionMeta) {
  const passwordHash = await hashPassword(input.password);
  return changeReference(ctx, async (tx) => {
    const tokenHash = hashToken(input.token);
    // Claimed with one statement, so a link opened twice at once works only once.
    const claimed = await tx.userToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    const row = await tx.userToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (claimed.count === 0 || !row || row.user.status === 'DISABLED')
      throw invalid('This link has expired or was already used. Ask for a new one.');
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash, status: 'ACTIVE' } });
    await tx.session.deleteMany({ where: { userId: row.userId } });
    await addAudit(tx, ctx, row.purpose === 'INVITE' ? 'auth.invite_accepted' : 'auth.password_reset', row.userId);
    return startSession(tx, row.userId, meta);
  });
}

/** What people may change about themselves. */
export async function updateProfile(ctx: Ctx, input: c.ProfileInput): Promise<c.Me> {
  const id = requireUser(ctx);
  const { defaultCountry } = await settingsOf(ctx.db);
  const phone = input.phone === undefined ? undefined : normalizePhone(input.phone, defaultCountry);
  if (input.phone && !phone)
    throw invalid('Check the phone number', { fields: { phone: 'Enter a valid phone number' } });
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { phone, automatedEmail: input.automatedEmail, appearance: input.appearance },
    });
    // Trying out colors is nobody else's business.
    const fields = changedFields(input).filter((f) => f !== 'appearance');
    if (fields.length > 0) await addAudit(tx, ctx, 'user.profile_changed', id, { fields });
  });
  return getMe(ctx);
}

export async function changePassword(
  ctx: Ctx,
  input: { currentPassword: string; newPassword: string },
  currentToken: string,
): Promise<void> {
  const id = requireUser(ctx);
  const user = await ctx.db.user.findUnique({ where: { id } });
  if (!user) throw notFound('User');
  if (!(await verifyPassword(user.passwordHash, input.currentPassword)))
    throw invalid('Your current password is not correct', { fields: { currentPassword: 'Not correct' } });
  const passwordHash = await hashPassword(input.newPassword);
  await ctx.db.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: id, tokenHash: { not: hashToken(currentToken) } } });
    await tx.userToken.deleteMany({ where: { userId: id } });
    await addAudit(tx, ctx, 'auth.password_changed', id);
  });
}
