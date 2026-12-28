import { z } from 'zod';
import { id, isoDate } from './common';

export const password = z.string().min(12, 'Use at least 12 characters').max(200);
export const loginInput = z.object({ email: z.email(), password: z.string().min(1).max(200) });
export const forgotPasswordInput = z.object({ email: z.email() });
export const setPasswordInput = z.object({ token: z.string().min(20).max(200), password });
export const changePasswordInput = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });

/** Colors offered by name. People may also pick any other. */
export const THEME_COLORS = {
  Blue: '#2383e2',
  Teal: '#0f9d8a',
  Green: '#2f9e44',
  Yellow: '#e0a100',
  Orange: '#e8710a',
  Red: '#e03e3e',
  Pink: '#d6408b',
  Purple: '#8250df',
  Brown: '#946b54',
} as const;
/** Black and white keeps the color in mind, so it comes back when that is switched off. The color ends up in a style. */
const colorChoice = z.object({ color: z.string().regex(/^#[0-9a-f]{6}$/), isMono: z.boolean() });
export type ColorChoice = z.infer<typeof colorChoice>;
export const appearance = z.object({
  mode: z.enum(['light', 'dark', 'system']),
  /** Buttons, switches and links */
  primary: colorChoice,
  /** What is selected: menu, rows and views */
  secondary: colorChoice,
  /** Counts, bars and unread marks */
  tertiary: colorChoice,
});
export type Appearance = z.infer<typeof appearance>;
const blue: ColorChoice = { color: THEME_COLORS.Blue, isMono: false };
export const DEFAULT_APPEARANCE: Appearance = { mode: 'light', primary: blue, secondary: blue, tertiary: blue };

export const me = z.object({
  id,
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  automatedEmail: z.boolean(),
  appearance,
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
  appearance: appearance.optional(),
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
