/** Users, teams and roles. */
import type * as c from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import {
  ALL_PERMISSIONS,
  can,
  conflict,
  forbidden,
  invalid,
  normalizeEmail,
  notFound,
  requirePermission,
  type Permission,
} from '@pentacrm/domain';
import type { z } from 'zod';
import { createLink } from './auth';
import { eraseAccess } from './connections';
import { changeReference } from './cache';
import { addAudit, changedFields, iso, isoOrNull, requireUser, type Ctx } from './context';

const userInclude = {
  role: { select: { id: true, key: true, name: true } },
  teams: { include: { team: { select: { id: true, name: true } } } },
} satisfies Prisma.UserInclude;
const userOut = (u: Prisma.UserGetPayload<{ include: typeof userInclude }>): c.User => ({
  id: u.id,
  name: u.name,
  email: u.email,
  status: u.status,
  role: u.role,
  teams: u.teams.map((t) => t.team),
  lastLoginAt: isoOrNull(u.lastLoginAt),
  createdAt: iso(u.createdAt),
});

export async function listUsers(ctx: Ctx): Promise<c.User[]> {
  requirePermission(ctx.actor, 'users.manage');
  const rows = await ctx.db.user.findMany({ include: userInclude, orderBy: [{ status: 'asc' }, { name: 'asc' }] });
  return rows.map(userOut);
}

/** Nobody can hand out, or act on, more access than they have themselves. */
function assertWithin(ctx: Ctx, permissions: string[]): void {
  if (permissions.some((p) => !ctx.actor.permissions.has(p as Permission)))
    throw forbidden('That role has permissions you do not have');
}
async function roleToGive(tx: Tx, ctx: Ctx, roleId: string) {
  const role = await tx.role.findUnique({ where: { id: roleId } });
  if (!role) throw invalid('That role no longer exists', { fields: { roleId: 'Choose a role' } });
  assertWithin(ctx, role.permissions);
  return role;
}
async function assertTeams(tx: Tx, teamIds: string[]): Promise<void> {
  if ((await tx.team.count({ where: { id: { in: teamIds } } })) !== new Set(teamIds).size)
    throw invalid('One of those teams no longer exists');
}
/** Serialises changes to who is an admin, so two requests cannot remove the last two at once. */
const lockAdmins = (tx: Tx) => tx.$queryRaw`SELECT id FROM "Role" WHERE key = 'admin' FOR UPDATE`;

export async function inviteUser(ctx: Ctx, input: z.output<typeof c.inviteUserInput>) {
  requirePermission(ctx.actor, 'users.manage');
  const email = normalizeEmail(input.email);
  if (!email) throw invalid('Check the email address', { fields: { email: 'Enter a valid email address' } });
  return ctx.db.$transaction(async (tx) => {
    await roleToGive(tx, ctx, input.roleId);
    await assertTeams(tx, input.teamIds);
    if (await tx.user.count({ where: { email } }))
      throw conflict('Someone with this email already has an account', { fields: { email: 'Already in use' } });
    const user = await tx.user.create({
      data: {
        email,
        name: input.name,
        roleId: input.roleId,
        teams: { create: [...new Set(input.teamIds)].map((teamId) => ({ teamId })) },
      },
      include: userInclude,
    });
    const { link, expiresAt } = await createLink(tx, ctx, user.id, 'INVITE');
    await addAudit(tx, ctx, 'user.invited', user.id, { role: user.role.name });
    return { user: userOut(user), link, expiresAt: iso(expiresAt) };
  });
}

async function userToManage(tx: Tx, ctx: Ctx, id: string) {
  const user = await tx.user.findUnique({ where: { id }, include: { role: true } });
  if (!user) throw notFound('User');
  assertWithin(ctx, user.role.permissions);
  return user;
}

export async function updateUser(ctx: Ctx, id: string, input: z.output<typeof c.userPatch>): Promise<c.User> {
  requirePermission(ctx.actor, 'users.manage');
  const revoke: (() => Promise<void>)[] = [];
  const saved = await changeReference(ctx, async (tx) => {
    await lockAdmins(tx);
    const user = await userToManage(tx, ctx, id);
    const { teamIds, ...fields } = input;
    const role = input.roleId && input.roleId !== user.roleId ? await roleToGive(tx, ctx, input.roleId) : null;
    const disabling = input.status === 'DISABLED' && user.status !== 'DISABLED';
    if (id === ctx.actor.userId && (disabling || role)) throw conflict('Ask another admin to change your own access');
    if (input.status === 'ACTIVE' && !user.passwordHash)
      throw conflict('This person has not chosen a password yet. Send them a new link instead.');
    if (user.role.key === 'admin' && user.status === 'ACTIVE' && (disabling || (role && role.key !== 'admin'))) {
      const others = await tx.user.count({
        where: { id: { not: id }, status: 'ACTIVE', role: { key: 'admin' } },
      });
      if (others === 0) throw conflict('The workspace needs at least one active admin');
    }
    if (teamIds) {
      await assertTeams(tx, teamIds);
      await tx.teamMember.deleteMany({ where: { userId: id, teamId: { notIn: teamIds } } });
      await tx.teamMember.createMany({
        data: [...new Set(teamIds)].map((teamId) => ({ teamId, userId: id })),
        skipDuplicates: true,
      });
    }
    if (disabling) {
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.userToken.deleteMany({ where: { userId: id } });
      // Their mailbox is theirs. The CRM stops reading it the moment the account is off.
      for (const row of await tx.connectorConnection.findMany({ where: { userId: id } }))
        revoke.push(await eraseAccess(tx, ctx, row));
    }
    const updated = await tx.user.update({ where: { id }, data: fields, include: userInclude });
    await addAudit(tx, ctx, disabling ? 'user.disabled' : 'user.updated', id, {
      fields: changedFields(input),
      ...(role ? { from: user.role.name, to: role.name } : {}),
    });
    return userOut(updated);
  });
  for (const tell of revoke) await tell();
  return saved;
}

/** A new invitation or password link, for an admin to pass on. */
export async function createUserLink(ctx: Ctx, id: string) {
  requirePermission(ctx.actor, 'users.manage');
  return ctx.db.$transaction(async (tx) => {
    const { status } = await userToManage(tx, ctx, id);
    if (status === 'DISABLED') throw conflict('Turn this account on again first');
    const { link, expiresAt } = await createLink(tx, ctx, id, status === 'INVITED' ? 'INVITE' : 'PASSWORD_RESET');
    await addAudit(tx, ctx, 'user.link_created', id);
    const user = await tx.user.findUniqueOrThrow({ where: { id }, include: userInclude });
    return { user: userOut(user), link, expiresAt: iso(expiresAt) };
  });
}

// ───────────── Teams ─────────────

export async function listTeams(ctx: Ctx): Promise<c.Team[]> {
  requireUser(ctx);
  const rows = await ctx.db.team.findMany({
    include: { members: { include: { user: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } } },
    orderBy: { name: 'asc' },
  });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    members: t.members.map((m) => ({ ...m.user, isLead: m.isLead })),
  }));
}

export async function saveTeam(ctx: Ctx, id: string | null, input: z.output<typeof c.teamInput>): Promise<c.Team[]> {
  requirePermission(ctx.actor, 'users.manage');
  await ctx.db.$transaction(async (tx) => {
    if (id && !(await tx.team.count({ where: { id } }))) throw notFound('Team');
    if (await tx.team.count({ where: { name: input.name, ...(id ? { id: { not: id } } : {}) } }))
      throw conflict('Another team already uses this name', { fields: { name: 'Already in use' } });
    const members = [...new Map(input.members.map((m) => [m.id, m])).values()];
    if ((await tx.user.count({ where: { id: { in: members.map((m) => m.id) } } })) !== members.length)
      throw invalid('One of those people no longer has an account');
    const team = id
      ? await tx.team.update({ where: { id }, data: { name: input.name } })
      : await tx.team.create({ data: { name: input.name } });
    await tx.teamMember.deleteMany({ where: { teamId: team.id } });
    await tx.teamMember.createMany({ data: members.map((m) => ({ teamId: team.id, userId: m.id, isLead: m.isLead })) });
    await addAudit(tx, ctx, id ? 'team.updated' : 'team.created', team.id, { members: members.length });
  });
  return listTeams(ctx);
}

export async function deleteTeam(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'users.manage');
  await ctx.db.$transaction(async (tx) => {
    if ((await tx.team.deleteMany({ where: { id } })).count === 0) throw notFound('Team');
    await addAudit(tx, ctx, 'team.deleted', id);
  });
}

// ───────────── Roles ─────────────

export async function listRoles(ctx: Ctx): Promise<c.Role[]> {
  if (!can(ctx.actor, 'users.manage')) requirePermission(ctx.actor, 'roles.manage');
  const rows = await ctx.db.role.findMany({
    include: { _count: { select: { users: true } } },
    orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    permissions: r.permissions,
    isSystem: r.isSystem,
    userCount: r._count.users,
  }));
}

export async function saveRole(ctx: Ctx, id: string | null, input: z.output<typeof c.roleInput>): Promise<c.Role> {
  requirePermission(ctx.actor, 'roles.manage');
  const permissions = [...new Set(input.permissions)];
  if (permissions.some((p) => !ALL_PERMISSIONS.includes(p as Permission))) throw invalid('Unknown permission');
  assertWithin(ctx, permissions);
  const saved = await ctx.db.$transaction(async (tx) => {
    const before = id
      ? await tx.role.findUnique({ where: { id }, include: { users: { select: { id: true } } } })
      : null;
    if (id && !before) throw notFound('Role');
    if (before) assertWithin(ctx, before.permissions);
    if (before?.key === 'admin') throw conflict('The Admin role always has every permission and cannot be changed');
    if (before?.users.some((u) => u.id === ctx.actor.userId))
      throw conflict('Ask another admin to change your own role');
    if (
      await tx.role.count({
        where: { name: { equals: input.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) },
      })
    )
      throw conflict('Another role already uses this name', { fields: { name: 'Already in use' } });
    const data = { name: input.name, description: input.description, permissions };
    const role = id
      ? await tx.role.update({ where: { id }, data })
      : await tx.role.create({ data: { ...data, key: `custom_${crypto.randomUUID().slice(0, 8)}` } });
    await addAudit(tx, ctx, id ? 'role.updated' : 'role.created', role.id, {
      name: role.name,
      added: permissions.filter((p) => !before?.permissions.includes(p)),
      removed: before?.permissions.filter((p) => !permissions.includes(p)) ?? [],
    });
    return role.id;
  });
  const role = (await listRoles(ctx)).find((r) => r.id === saved);
  if (!role) throw notFound('Role');
  return role;
}

export async function deleteRole(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'roles.manage');
  await ctx.db.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw notFound('Role');
    if (role.isSystem) throw conflict('Built-in roles cannot be deleted');
    if (role._count.users > 0) throw conflict('Move everyone to another role first');
    await tx.role.delete({ where: { id } });
    await addAudit(tx, ctx, 'role.deleted', id, { name: role.name });
  });
}
