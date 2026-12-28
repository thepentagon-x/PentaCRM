import { z } from 'zod';
import { id, isoDate } from './common';

export const password = z.string().min(12, 'Use at least 12 characters').max(200);
export const loginInput = z.object({ email: z.email(), password: z.string().min(1).max(200) });
export const forgotPasswordInput = z.object({ email: z.email() });
export const setPasswordInput = z.object({ token: z.string().min(20).max(200), password });
export const changePasswordInput = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });

export const me = z.object({
  id,
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  automatedEmail: z.boolean(),
  role: z.object({ id, key: z.string(), name: z.string() }),
  permissions: z.array(z.string()),
  workspace: z.object({
    name: z.string(),
    defaultCurrency: z.string(),
    defaultCountry: z.string(),
    timezone: z.string(),
    demoMode: z.boolean(),
  }),
});
export type Me = z.infer<typeof me>;
/** Only what is given changes. */
export const profileInput = z.object({
  phone: z.string().trim().max(40).nullable().optional(),
  automatedEmail: z.boolean().optional(),
});
export type ProfileInput = z.infer<typeof profileInput>;

export const userStatus = z.enum(['INVITED', 'ACTIVE', 'DISABLED']);
export const user = z.object({
  id,
  name: z.string(),
  email: z.string(),
  status: userStatus,
  role: z.object({ id, key: z.string(), name: z.string() }),
  teams: z.array(z.object({ id, name: z.string() })),
  lastLoginAt: isoDate.nullable(),
  createdAt: isoDate,
});
export type User = z.infer<typeof user>;
export const inviteUserInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254),
  roleId: id,
  teamIds: z.array(id).max(20).default([]),
});
export const userPatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  roleId: id.optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  teamIds: z.array(id).max(20).optional(),
});
/** Returned once, so an admin can pass the link on when email is not set up. */
export const inviteResult = z.object({ user, link: z.string(), expiresAt: isoDate });

export const role = z.object({
  id,
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  permissions: z.array(z.string()),
  isSystem: z.boolean(),
  userCount: z.number(),
});
export type Role = z.infer<typeof role>;
export const roleInput = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).nullable().optional(),
  permissions: z.array(z.string()).max(50),
});
export const team = z.object({
  id,
  name: z.string(),
  members: z.array(z.object({ id, name: z.string(), isLead: z.boolean() })),
});
export type Team = z.infer<typeof team>;
export const teamInput = z.object({
  name: z.string().trim().min(1).max(80),
  members: z.array(z.object({ id, isLead: z.boolean().default(false) })).max(200),
});
