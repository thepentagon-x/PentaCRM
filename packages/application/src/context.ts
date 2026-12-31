import type Anthropic from '@anthropic-ai/sdk';
import type { SecretBox } from '@pentacrm/auth';
import type { ConnectorRegistry, Http, OAuthApps } from '@pentacrm/connector-sdk';
import type { Db, Prisma, Tx } from '@pentacrm/database';
import { can, forbidden, invalid, type Actor } from '@pentacrm/domain';
import type { CacheStore } from './cache';
import type { FileStore } from './files';

/** What a process provides to the services. */
export interface Deps {
  db: Db;
  files: FileStore;
  webOrigin: string;
  demoMode: boolean;
  secrets: SecretBox;
  connectors: ConnectorRegistry;
  oauthApps: OAuthApps;
  /** The only way out to other services. Tests replace it. */
  http: Http;
  /** Speeds up reading. Without it everything is read from the database. */
  cache?: CacheStore;
  /** Made by createClaude. Without it the AI features are not there. */
  claude?: Anthropic;
}

/** Passed to every service. The actor decides what may be read or changed. */
export interface Ctx extends Deps {
  actor: Actor;
  requestId?: string;
  ip?: string;
  /** How many automations led to this change. Stops automations triggering each other forever. */
  depth?: number;
}

interface Links {
  leadId?: string | null;
  dealId?: string | null;
  contactId?: string | null;
  organizationId?: string | null;
}

const via = (ctx: Ctx) => (ctx.actor.via ? { via: ctx.actor.via } : {});

/** Adds a line to the timeline. The summary follows the actor's name: "moved this lead to Qualified". */
export async function addActivity(
  tx: Tx,
  ctx: Ctx,
  entry: Links & {
    type: string;
    summary: string;
    detail?: string | null;
    /** The note or comment quoted in `detail`, so the copy can follow later changes to it. */
    refId?: string;
    isPrivate?: boolean;
    occurredAt?: Date;
  },
): Promise<void> {
  const { detail, refId, ...rest } = entry;
  await tx.activity.create({
    data: {
      ...rest,
      actorId: ctx.actor.userId,
      data: { ...(detail ? { detail: detail.slice(0, 500) } : {}), ...(refId ? { refId } : {}), ...via(ctx) },
    },
  });
}

/** `changes` holds field names, counts and settings. Never put an email address, phone number or secret in it. */
export async function addAudit(
  tx: Tx,
  ctx: Ctx,
  action: string,
  entityId: string | null,
  changes: Prisma.InputJsonObject = {},
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: ctx.actor.userId,
      action,
      entityType: action.split('.')[0] ?? action,
      entityId,
      changes: { ...changes, ...via(ctx) },
      requestId: ctx.requestId,
      ip: ctx.ip,
    },
  });
}

/**
 * Adds something that went wrong to the audit log. `message` must be our own wording: an unexpected error can quote
 * what a person wrote. It never fails itself, so the first problem stays the one that is reported.
 */
export async function recordError(
  ctx: Ctx,
  kind: string,
  entityId: string | null,
  changes: { message: string } & Prisma.InputJsonObject,
): Promise<void> {
  await addAudit(ctx.db, ctx, `error.${kind}`, entityId, changes).catch(() => undefined);
}

/** Saved with the change; the worker publishes it to the queues. */
export async function addEvent(
  tx: Tx,
  ctx: Ctx,
  type: string,
  entityType: string,
  entityId: string,
  payload: Prisma.InputJsonObject = {},
): Promise<void> {
  await tx.outboxEvent.create({ data: { type, entityType, entityId, payload, depth: ctx.depth ?? 0 } });
}

/** Tells someone about something another person did. Nobody is told about their own actions. */
export async function notify(
  tx: Tx,
  ctx: Ctx,
  userIds: (string | null | undefined)[],
  entry: { type: string; title: string; body?: string | null; link?: string; dedupeKey?: string },
): Promise<void> {
  const to = [...new Set(userIds)].filter((id): id is string => !!id && id !== ctx.actor.userId);
  if (to.length === 0) return;
  await tx.notification.createMany({
    data: to.map((userId) => ({
      ...entry,
      userId,
      dedupeKey: entry.dedupeKey ? `${entry.dedupeKey}:${userId}` : undefined,
    })),
    skipDuplicates: true,
  });
}

/** Someone signed in, as opposed to a job or a webhook. */
export function requireUser(ctx: Ctx): string {
  if (!ctx.actor.userId) throw forbidden();
  return ctx.actor.userId;
}

/** Limits a lead or deal query to records the actor may see. Merge into every such query. */
export const ownScope = (ctx: Ctx): { ownerId?: string } =>
  can(ctx.actor, 'records.read_all') ? {} : { ownerId: ctx.actor.userId ?? '00000000-0000-0000-0000-000000000000' };

/** The owner a new record gets. Only people who may assign can choose someone else. */
export function ownerForNew(ctx: Ctx, requested: string | null | undefined): string | null {
  if (can(ctx.actor, 'records.assign')) return requested === undefined ? ctx.actor.userId : requested;
  if (requested && requested !== ctx.actor.userId) throw forbidden('You can only add records assigned to yourself');
  return ctx.actor.userId;
}

export async function assertActiveUser(tx: Tx, userId: string): Promise<{ id: string; name: string }> {
  const user = await tx.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, select: { id: true, name: true } });
  if (!user) throw invalid('That person cannot be assigned work', { fields: { ownerId: 'Choose an active user' } });
  return user;
}

export const iso = (d: Date) => d.toISOString();
export const isoOrNull = (d: Date | null) => d?.toISOString() ?? null;
export const dayOrNull = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
export const toDate = (v: string | null | undefined) => (v ? new Date(v) : v === null ? null : undefined);
export const ref = (r: { id: string; name: string } | null) => r && { id: r.id, name: r.name };
/** Names of the fields a patch sets, for the audit log. */
export const changedFields = (patch: object) =>
  Object.entries(patch)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);

/**
 * Fields whose old and new values go into the audit log. None may say who a customer is or hold text that somebody
 * typed freely about them: the log outlives a deleted record, and every other field is logged by name only.
 */
const LOGGED_VALUES = new Set([
  'dealValue',
  'value',
  'currency',
  'probability',
  'expectedCloseDate',
  'enquiredAt',
  'followUpAt',
  'dueAt',
  'remindBeforeMin',
  'status',
  'priority',
  'sourceId',
  'campaignId',
  'assigneeId',
  'adUserDataConsent',
  'adPersonalizationConsent',
]);
const plain = (key: string, value: unknown): string | number | null =>
  value instanceof Date
    ? key === 'expectedCloseDate'
      ? iso(value).slice(0, 10)
      : iso(value)
    : value === null || value === undefined
      ? null
      : typeof value === 'number'
        ? value
        : typeof value === 'object'
          ? // An amount from the database.
            Number(value)
          : String(value);

/** What an edit really changed, for the audit log: the row before and after, and what was asked. Null for nothing. */
export function difference(before: object, after: object, asked: object): Prisma.InputJsonObject | null {
  const [old, now] = [new Map(Object.entries(before)), new Map(Object.entries(after))];
  // Tags and custom fields are not in the row, so they count as changed.
  const fields = changedFields(asked).filter(
    (key) => !now.has(key) || plain(key, old.get(key)) !== plain(key, now.get(key)),
  );
  if (fields.length === 0) return null;
  const values = fields
    .filter((key) => LOGGED_VALUES.has(key))
    .map((key) => [key, { from: plain(key, old.get(key)), to: plain(key, now.get(key)) }]);
  return { fields, ...(values.length > 0 ? { values: Object.fromEntries(values) } : {}) };
}

export const pageArgs = (q: { page: number; pageSize: number }) => ({
  skip: (q.page - 1) * q.pageSize,
  take: q.pageSize,
});
export async function settingsOf(tx: Tx) {
  return tx.workspace.findFirstOrThrow();
}
