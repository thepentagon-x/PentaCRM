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

export async function emptyDatabase(db: Db): Promise<void> {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT quote_ident(tablename) AS name FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  // Names come from the catalogue and are quoted by PostgreSQL.
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `public.${t.name}`).join(', ')} RESTART IDENTITY CASCADE`);
}
