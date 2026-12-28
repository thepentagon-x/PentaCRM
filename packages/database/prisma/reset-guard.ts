import type { Db } from '../src/index';

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const NAMES = new Set(['pentacrm', 'pentacrm_test']);

/** Why this database must not be wiped, or null when it is PentaCRM's own local demo. */
export function refusalFor(env: Record<string, string | undefined>): string | null {
  if (env.DEMO_MODE !== 'true') return 'DEMO_MODE is not "true".';
  if (env.NODE_ENV === 'production') return 'NODE_ENV is "production".';
  let url: URL;
  try {
    url = new URL(env.DATABASE_URL ?? '');
  } catch {
    return 'DATABASE_URL is missing or not valid.';
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) return 'DATABASE_URL is not PostgreSQL.';
  // The driver lets query parameters override the host and database name, so allow none but "schema".
  const extra = [...url.searchParams.keys()].filter((k) => k !== 'schema');
  if (extra.length > 0) return 'DATABASE_URL has extra parameters.';
  if (!LOCAL.has(url.hostname)) return 'The database is not on this computer.';
  if (!NAMES.has(url.pathname.slice(1))) return 'The database is not named pentacrm.';
  return null;
}

/** Checks what is actually in the database, not just its address. */
export async function refusalForContent(db: Db): Promise<string | null> {
  const [ours] = await db.$queryRaw<{ ok: boolean }[]>`
    SELECT to_regclass('public."Workspace"') IS NOT NULL AND to_regclass('public."LeadTouch"') IS NOT NULL AS ok`;
  if (!ours?.ok) return 'The database does not contain PentaCRM tables. Run pnpm db:migrate first.';
  const real = await db.user.count({ where: { isDemo: false } });
  return real > 0 ? `It has ${real} account(s) that are not demo accounts.` : null;
}

/**
 * CRM records and their history. Everything else is configuration and survives a reset: settings,
 * roles, users, teams, stages, sources, campaigns, tags, custom fields, views, forms, automations
 * and integrations.
 */
const RECORD_TABLES = [
  'Lead',
  'LeadTouch',
  'LeadTag',
  'LeadStageHistory',
  'LeadAssignment',
  'DuplicateMatch',
  'Organization',
  'Contact',
  'Deal',
  'DealStageHistory',
  'Task',
  'Note',
  'Comment',
  'CommentMention',
  'Activity',
  'CallLog',
  'Attachment',
  'EmailThread',
  'EmailMessage',
  'Message',
  'CustomFieldValue',
  'FormSubmission',
  'AutomationExecution',
  'ExternalIdentity',
  'WebhookEvent',
  'WebhookDelivery',
  'ConversionEvent',
  'ConversionUploadLog',
  'ImportJob',
  'AuditLog',
  'Notification',
  'OutboxEvent',
  'IdempotencyKey',
];

/** Deletes the records and returns the storage keys of files that belonged to them. */
export async function deleteRecords(db: Db): Promise<string[]> {
  return db.$transaction(async (tx) => {
    const [attachments, imports] = await Promise.all([
      tx.attachment.findMany({ select: { storageKey: true } }),
      tx.importJob.findMany({ select: { storageKey: true } }),
    ]);
    // Without CASCADE on purpose: if configuration ever points at a record, this fails instead of deleting it.
    await tx.$executeRawUnsafe(`TRUNCATE ${RECORD_TABLES.map((t) => `public."${t}"`).join(', ')} RESTART IDENTITY`);
    return [...attachments, ...imports].map((f) => f.storageKey);
  });
}
