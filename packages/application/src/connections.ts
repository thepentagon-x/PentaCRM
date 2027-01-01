/** Connecting, checking and disconnecting outside services. Secrets are opened only here. */
import {
  ProviderError,
  authorizeUrl,
  exchangeCode,
  newVerifier,
  refreshTokens,
  revokeToken,
  type Connector,
  type OAuthClient,
  type Operations,
  type Session,
} from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { ConnectorConnection, Prisma, Tx } from '@pentacrm/database';
import {
  DomainError,
  SYSTEM_ACTOR,
  can,
  conflict,
  forbidden,
  invalid,
  notFound,
  requirePermission,
} from '@pentacrm/domain';
import { z } from 'zod';
import { MAPPABLE } from './capture';
import { addAudit, addEvent, isoOrNull, requireUser, type Ctx, type Deps } from './context';
import { removeMailIn } from './emails';

type Secrets = Record<string, string>;
/** Connections that may be used for work. */
export const USABLE = ['CONNECTED', 'SYNCING', 'DEMO'] as const;
/** Written by OAuth, as opposed to typed in by an admin. */
const TOKENS = ['accessToken', 'refreshToken'];

const sealContext = (id: string) => `connection:${id}`;
const openSecrets = (deps: Deps, row: Pick<ConnectorConnection, 'id' | 'secretsEncrypted'>): Secrets =>
  row.secretsEncrypted ? deps.secrets.open<Secrets>(row.secretsEncrypted, sealContext(row.id)) : {};
const sealSecrets = (deps: Deps, id: string, secrets: Secrets) =>
  Object.keys(secrets).length > 0 ? deps.secrets.seal(secrets, sealContext(id)) : null;
const withoutTokens = (secrets: Secrets) =>
  Object.fromEntries(Object.entries(secrets).filter(([key]) => !TOKENS.includes(key)));

function connectorOf(deps: Deps, key: string): Connector {
  const connector = deps.connectors.get(key);
  if (!connector) throw notFound('Integration');
  return connector;
}

/** The server's own app for signing in. It is used for the sign-in only: connectors and rows never get it. */
const oauthAppOf = (deps: Deps, connector: Connector): OAuthClient | undefined =>
  connector.oauth && deps.oauthApps[connector.oauth.provider];
function signInState(deps: Deps, connector: Connector, settings: ConnectorConnection | null): c.Connector['signIn'] {
  if (!connector.oauth) return null;
  if (!oauthAppOf(deps, connector)) return 'needs_app';
  return connector.config.safeParse(settings?.config ?? {}).success ? 'ready' : 'needs_settings';
}

/**
 * Personal connectors can have two kinds of rows: one without a user that holds shared settings,
 * and one for each person that holds their access.
 */
const settingsRow = (deps: Deps, key: string) =>
  deps.db.connectorConnection.findFirst({ where: { connectorKey: key, userId: null } });
const accessRow = (ctx: Ctx, connector: Connector) =>
  ctx.db.connectorConnection.findFirst({
    where: { connectorKey: connector.key, userId: connector.scope === 'user' ? requireUser(ctx) : null },
  });

function assertManage(ctx: Ctx, connector: Connector): void {
  if (connector.scope === 'user') requireUser(ctx);
  else requirePermission(ctx.actor, 'connectors.manage');
}

export const webhookUrl = (deps: Deps, key: string) => `${deps.webOrigin}/api/v1/webhooks/${key}`;
export const oauthRedirectUri = (deps: Deps) => `${deps.webOrigin}/api/v1/connectors/oauth/callback`;

// ───────────── Reading ─────────────

async function connectorOut(ctx: Ctx, connector: Connector): Promise<c.Connector> {
  const manage = can(ctx.actor, 'connectors.manage');
  const settings = await settingsRow(ctx, connector.key);
  const access = connector.scope === 'user' ? await accessRow(ctx, connector) : settings;
  const row = access ?? settings;
  const status = access?.status ?? 'DISCONNECTED';
  const own = connector.scope === 'user' || manage;
  const shared = await ctx.db.connectorConnection.findFirst({
    where: { connectorKey: connector.key, isShared: true, id: { not: access?.id } },
  });
  return {
    key: connector.key,
    name: connector.name,
    version: connector.version,
    description: connector.description,
    category: connector.category,
    capabilities: connector.capabilities,
    auth: connector.oauth ? 'oauth2' : 'secret',
    signIn: signInState(ctx, connector, settings),
    scope: connector.scope,
    configFields: manage ? connector.configFields : [],
    webhookUrl:
      manage && connector.live.webhooks
        ? connector.path
          ? `${ctx.webOrigin}/api/v1${connector.path}`
          : webhookUrl(ctx, connector.key)
        : null,
    teamMailbox: shared?.accountLabel ?? null,
    connection: row && {
      id: row.id,
      status,
      isShared: access?.isShared ?? false,
      accountLabel: own ? (access?.accountLabel ?? null) : null,
      config: manage ? ((settings?.config as Record<string, unknown> | undefined) ?? {}) : {},
      secretsSet: manage && settings ? Object.keys(withoutTokens(openSecrets(ctx, settings))) : [],
      authExpiresAt: null,
      lastSyncAt: isoOrNull(access?.lastSyncAt ?? null),
      lastHealthCheckAt: isoOrNull(access?.lastHealthCheckAt ?? null),
      lastError: own ? (access?.lastError ?? null) : null,
      storedEmails:
        access && connector.capabilities.includes('email')
          ? await ctx.db.emailMessage.count({ where: { thread: { connectionId: access.id } } })
          : 0,
    },
  };
}

export async function listConnectors(ctx: Ctx): Promise<c.Connector[]> {
  requireUser(ctx);
  return Promise.all(ctx.connectors.all.map((connector) => connectorOut(ctx, connector)));
}
export async function getConnector(ctx: Ctx, key: string): Promise<c.Connector> {
  requireUser(ctx);
  return connectorOut(ctx, connectorOf(ctx, key));
}

// ───────────── Settings ─────────────

export async function saveConnectorConfig(
  ctx: Ctx,
  key: string,
  input: z.output<typeof c.connectorConfigInput>,
): Promise<c.Connector> {
  requirePermission(ctx.actor, 'connectors.manage');
  const connector = connectorOf(ctx, key);
  if (connector.configFields.length === 0) throw invalid('This integration has no settings');
  const parsed = connector.config.safeParse(
    // Empty optional settings are left out, so the connector's own defaults apply.
    Object.fromEntries(Object.entries(input.config).filter(([, v]) => v !== null && v !== '')),
  );
  const fields: Record<string, string> = {};
  if (!parsed.success) for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? '')] ??= issue.message;

  const existing = await settingsRow(ctx, key);
  const stored = existing ? openSecrets(ctx, existing) : {};
  const secretKeys = connector.configFields.filter((f) => f.type === 'secret');
  const typed = Object.fromEntries(
    secretKeys.flatMap((f) => (input.secrets[f.key]?.trim() ? [[f.key, input.secrets[f.key]?.trim() ?? '']] : [])),
  );
  for (const f of secretKeys)
    if (typed[f.key] && f.minLength && (typed[f.key]?.length ?? 0) < f.minLength)
      fields[f.key] = `Use at least ${f.minLength} characters`;
  for (const f of secretKeys) if (f.required && !typed[f.key] && !stored[f.key]) fields[f.key] = 'Enter this value';
  if (!parsed.success || Object.keys(fields).length > 0) throw invalid('Check the settings', { fields });

  const config = parsed.data as Prisma.InputJsonObject;
  const keepAccess = !!connector.oauth && existing && existing.status !== 'DEMO';
  await ctx.db.$transaction(async (tx) => {
    const row =
      existing ?? (await tx.connectorConnection.create({ data: { connectorKey: key, label: connector.name } }));
    await tx.connectorConnection.update({
      where: { id: row.id },
      data: {
        config,
        secretsEncrypted: sealSecrets(ctx, row.id, { ...stored, ...typed }),
        lastError: null,
        ...(keepAccess ? {} : { status: 'DISCONNECTED', accountLabel: null, syncCursor: null, authExpiresAt: null }),
      },
    });
    // Names of the settings only. Their values can identify accounts, and secrets never leave the box.
    await addAudit(tx, ctx, 'connector.configured', row.id, {
      connector: key,
      fields: Object.keys(config),
      secrets: Object.keys(typed),
    });
  });
  // Without OAuth there is no separate step to connect, so the settings are tried right away.
  if (!connector.oauth || keepAccess) await checkConnector(ctx, key).catch(ignoreProviderError);
  return connectorOut(ctx, connector);
}
const ignoreProviderError = (error: unknown) => {
  // Already saved with the connection, where the page shows it.
  if (!(error instanceof DomainError)) throw error;
};

// ───────────── OAuth ─────────────

const oauthState = z.object({ key: z.string(), userId: z.string(), verifier: z.string(), expires: z.number() });

/** Returns the address to send the person to. */
export async function startConnecting(ctx: Ctx, key: string): Promise<{ url: string }> {
  const connector = connectorOf(ctx, key);
  assertManage(ctx, connector);
  const userId = requireUser(ctx);
  const settings = await settingsRow(ctx, key);
  const app = oauthAppOf(ctx, connector);
  if (!connector.oauth || !app) {
    // Nothing real is set up. In demo mode the simulator takes its place, and says so everywhere.
    if (!ctx.demoMode) throw invalid('An admin has to set up the Google app on the server first');
    await connectDemo(ctx, connector);
    return { url: `/settings/integrations/${key}` };
  }
  if (signInState(ctx, connector, settings) !== 'ready') throw invalid('Fill in the settings first, then connect');
  const verifier = newVerifier();
  return {
    url: authorizeUrl(connector.oauth, {
      clientId: app.clientId,
      redirectUri: oauthRedirectUri(ctx),
      verifier,
      // Encrypted, so it cannot be forged and does not show the verifier.
      state: ctx.secrets.seal({ key, userId, verifier, expires: Date.now() + 10 * 60_000 }, 'oauth-state'),
    }),
  };
}

async function connectDemo(ctx: Ctx, connector: Connector): Promise<void> {
  const row = await accessRow(ctx, connector);
  const userId = connector.scope === 'user' ? requireUser(ctx) : null;
  const user = userId ? await ctx.db.user.findUniqueOrThrow({ where: { id: userId } }) : null;
  const data = { status: 'DEMO' as const, accountLabel: user?.email ?? 'Demo account', lastError: null };
  await ctx.db.$transaction(async (tx) => {
    const { id } = row
      ? await tx.connectorConnection.update({ where: { id: row.id }, data })
      : await tx.connectorConnection.create({
          data: { ...data, connectorKey: connector.key, label: connector.name, userId },
        });
    await addAudit(tx, ctx, 'connector.connected', id, { connector: connector.key, demo: true });
  });
}

/** Handles the return from the provider. Returns the page to show next. */
export async function finishConnecting(
  ctx: Ctx,
  query: { state?: string; code?: string; error?: string },
): Promise<string> {
  const userId = requireUser(ctx);
  let state: z.infer<typeof oauthState>;
  try {
    state = oauthState.parse(ctx.secrets.open(query.state ?? '', 'oauth-state'));
  } catch {
    throw invalid('This link is not valid. Start again from Integrations.');
  }
  // Someone else's half-finished connection must not end up on this account, or the other way round.
  if (state.userId !== userId) throw forbidden('Sign in as the person who started this connection');
  const page = `/settings/integrations/${state.key}`;
  if (state.expires < Date.now() || query.error || !query.code) return `${page}?error=1`;
  const connector = connectorOf(ctx, state.key);
  assertManage(ctx, connector);
  const settings = await settingsRow(ctx, state.key);
  const app = oauthAppOf(ctx, connector);
  if (!connector.oauth || !app || signInState(ctx, connector, settings) !== 'ready') return `${page}?error=1`;

  const shared = settings ? openSecrets(ctx, settings) : {};
  const config = (settings?.config ?? {}) as Record<string, unknown>;
  try {
    const tokens = await exchangeCode(ctx.http, connector.oauth, {
      ...app,
      code: query.code,
      verifier: state.verifier,
      redirectUri: oauthRedirectUri(ctx),
    });
    if (!tokens.refreshToken) throw new ProviderError('auth', 'No lasting access was given');
    const access = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    const session: Session = { config, secrets: { ...shared, ...access }, account: null, http: ctx.http };
    let account: string | undefined;
    let problem: string | null = null;
    try {
      account = (await connector.live.check(session)).account;
    } catch (error) {
      // Signing in worked, so the access is kept and the page says what else is wrong.
      if (!(error instanceof ProviderError)) throw error;
      problem = error.message;
    }
    await ctx.db.$transaction(async (tx) => {
      const existing = await tx.connectorConnection.findFirst({
        where: { connectorKey: connector.key, userId: connector.scope === 'user' ? userId : null },
      });
      const row =
        existing ??
        (await tx.connectorConnection.create({
          data: {
            connectorKey: connector.key,
            label: connector.name,
            userId: connector.scope === 'user' ? userId : null,
          },
        }));
      const secrets = connector.scope === 'user' ? access : { ...shared, ...access };
      await tx.connectorConnection.update({
        where: { id: row.id },
        data: {
          status: problem ? 'ERROR' : 'CONNECTED',
          lastError: problem,
          lastHealthCheckAt: new Date(),
          // Null when the service did not say. The address of an earlier account must not stay.
          accountLabel: account ?? null,
          authExpiresAt: tokens.expiresAt ?? null,
          secretsEncrypted: sealSecrets(ctx, row.id, secrets),
          // Unless it is surely the same mailbox, it starts from the beginning and is not shared.
          ...(account && account === row.accountLabel ? {} : { syncCursor: null, isShared: false }),
        },
      });
      await addAudit(tx, ctx, 'connector.connected', row.id, { connector: connector.key });
      if (!problem && connector.capabilities.includes('sync'))
        await addEvent(tx, ctx, 'connector.sync', 'connection', row.id);
    });
    return page;
  } catch (error) {
    if (error instanceof ProviderError) return `${page}?error=1`;
    throw error;
  }
}

// ───────────── Using a connection ─────────────

export interface OpenConnection {
  row: ConnectorConnection;
  connector: Connector;
  operations: Operations;
  session: Session;
}

/** Decrypts the access for one job, and renews it when it is about to expire. */
export async function openConnection(deps: Deps, id: string): Promise<OpenConnection> {
  const row = await deps.db.connectorConnection.findUniqueOrThrow({ where: { id } });
  const connector = connectorOf(deps, row.connectorKey);
  if (row.userId && !(await deps.db.user.count({ where: { id: row.userId, status: 'ACTIVE' } })))
    throw new ProviderError('auth', 'This account is turned off');
  if (row.status === 'DEMO') {
    if (!deps.demoMode) throw new ProviderError('auth', 'Demo mode is off. Connect a real account.');
    return {
      row,
      connector,
      operations: connector.demo,
      session: { config: {}, secrets: {}, account: row.accountLabel, http: refuseToConnect },
    };
  }
  const settings = row.userId ? await settingsRow(deps, connector.key) : row;
  if (row.status === 'DISCONNECTED' || row.status === 'NOT_CONFIGURED')
    throw new ProviderError('auth', 'This integration is not connected');
  const config = (settings?.config ?? {}) as Record<string, unknown>;
  const shared = settings ? openSecrets(deps, settings) : {};
  let own = openSecrets(deps, row);
  if (connector.oauth) {
    const app = oauthAppOf(deps, connector);
    if (!app) throw new ProviderError('auth', 'The Google app is not set up on the server');
    if (!own.refreshToken) throw new ProviderError('auth', 'Connect again to continue');
    if (!own.accessToken || (row.authExpiresAt && row.authExpiresAt.getTime() < Date.now() + 60_000)) {
      const fresh = await refreshTokens(deps.http, connector.oauth, {
        ...app,
        refreshToken: own.refreshToken,
      });
      own = { ...own, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken ?? own.refreshToken };
      // Only if nothing changed meanwhile: a disconnect must not be undone by a late renewal.
      await deps.db.connectorConnection.updateMany({
        where: { id, secretsEncrypted: row.secretsEncrypted },
        data: { secretsEncrypted: sealSecrets(deps, id, own), authExpiresAt: fresh.expiresAt ?? null },
      });
    }
  }
  return {
    row,
    connector,
    operations: connector.live,
    session: { config, secrets: { ...shared, ...own }, account: row.accountLabel, http: deps.http },
  };
}
const refuseToConnect: Session['http'] = () => Promise.reject(new ProviderError('rejected', 'Demo mode sends nothing'));

/** The first usable shared connection of a kind, such as the one that sends messages. */
export async function connectionFor(deps: Deps, capability: 'messages' | 'calls'): Promise<ConnectorConnection | null> {
  const keys = deps.connectors.all.filter((c) => c.capabilities.includes(capability)).map((c) => c.key);
  return deps.db.connectorConnection.findFirst({
    where: { connectorKey: { in: keys }, userId: null, status: { in: [...USABLE] } },
    orderBy: { createdAt: 'asc' },
  });
}

/** Asks an outside service while someone waits. Its refusal becomes a message they can read. */
export async function askService<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProviderError) throw new DomainError('UPSTREAM', error.message);
    throw error;
  }
}

/** Records a failure on the connection. Its message is safe to show; anything unexpected gets a general one. */
export async function connectionFailed(deps: Deps, id: string, error: unknown): Promise<void> {
  const lastError = error instanceof ProviderError ? error.message : 'Something went wrong';
  await deps.db.$transaction(async (tx) => {
    const before = await tx.connectorConnection.findUnique({ where: { id } });
    const { count } = await tx.connectorConnection.updateMany({
      where: { id, status: { in: ['CONNECTED', 'SYNCING', 'ERROR'] } },
      data: { status: 'ERROR', lastError },
    });
    // The hourly check finds the same problem again and again. The log needs it once.
    if (count > 0 && !(before?.status === 'ERROR' && before.lastError === lastError))
      await addAudit(tx, { ...deps, actor: SYSTEM_ACTOR }, 'error.connection_failed', id, {
        message: lastError,
        connector: before?.connectorKey ?? '',
      });
  });
}

/** Asks the service whether the access works, and saves the answer. */
export async function checkConnection(deps: Deps, id: string): Promise<void> {
  try {
    const { row, operations, session } = await openConnection(deps, id);
    const { account } = await operations.check(session);
    if (account && row.isShared && account !== row.accountLabel)
      await deps.db.connectorConnection.updateMany({ where: { id }, data: { isShared: false, syncCursor: null } });
    await deps.db.connectorConnection.updateMany({
      where: { id, status: { notIn: ['DISCONNECTED', 'NOT_CONFIGURED'] } },
      data: { lastHealthCheckAt: new Date(), lastError: null, ...(account ? { accountLabel: account } : {}) },
    });
    await deps.db.connectorConnection.updateMany({ where: { id, status: 'ERROR' }, data: { status: 'CONNECTED' } });
  } catch (error) {
    await deps.db.connectorConnection.updateMany({ where: { id }, data: { lastHealthCheckAt: new Date() } });
    await connectionFailed(deps, id, error);
    throw error;
  }
}

async function ownConnection(ctx: Ctx, key: string): Promise<{ connector: Connector; row: ConnectorConnection }> {
  const connector = connectorOf(ctx, key);
  assertManage(ctx, connector);
  const row = await accessRow(ctx, connector);
  if (!row) throw invalid('Connect it first');
  return { connector, row };
}

export async function checkConnector(ctx: Ctx, key: string): Promise<void> {
  const { connector, row } = await ownConnection(ctx, key);
  // Services with keys instead of a sign-in are connected as soon as the keys work.
  if (!connector.oauth && row.status === 'DISCONNECTED' && row.secretsEncrypted)
    await ctx.db.connectorConnection.update({ where: { id: row.id }, data: { status: 'ERROR' } });
  await askService(() => checkConnection(ctx, row.id));
}

// ───────────── Outside lead forms ─────────────

/** The forms on the other side, and where their answers go. */
export async function listOutsideForms(ctx: Ctx, key: string): Promise<c.OutsideForms> {
  requirePermission(ctx.actor, 'connectors.manage');
  const { row } = await ownConnection(ctx, key);
  const data = await askService(async () => {
    const { operations, session } = await openConnection(ctx, row.id);
    if (!operations.leads?.forms) throw invalid('This integration cannot list its forms');
    return operations.leads.forms(session);
  });
  return { data, mapping: row.fieldMapping as Record<string, string> };
}

export async function saveFieldMapping(ctx: Ctx, key: string, mapping: Record<string, string>): Promise<void> {
  requirePermission(ctx.actor, 'connectors.manage');
  const { row } = await ownConnection(ctx, key);
  const custom = await ctx.db.customFieldDefinition.findMany({
    where: { recordType: 'LEAD', isActive: true },
    select: { key: true },
  });
  const allowed = new Set<string>([...MAPPABLE, ...custom.map((f) => `cf_${f.key}`)]);
  if (Object.values(mapping).some((target) => !allowed.has(target))) throw invalid('Choose one of the lead fields');
  await ctx.db.$transaction(async (tx) => {
    await tx.connectorConnection.update({ where: { id: row.id }, data: { fieldMapping: mapping } });
    await addAudit(tx, ctx, 'connector.fields_mapped', row.id, { connector: key, count: Object.keys(mapping).length });
  });
}

/** Lets the team send from the mailbox this person connected, or stops that. */
export async function shareMailbox(ctx: Ctx, key: string, isShared: boolean): Promise<void> {
  requirePermission(ctx.actor, 'connectors.manage');
  const { connector, row } = await ownConnection(ctx, key);
  if (connector.scope !== 'user' || !connector.capabilities.includes('email'))
    throw invalid('Only a mailbox can be shared');
  if (isShared && !(row.accountLabel && USABLE.some((s) => s === row.status))) throw conflict('Connect it first');
  await ctx.db.$transaction(async (tx) => {
    // The database allows one. Two people sharing at once wait for each other here.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`shared:${key}`}, 0))`;
    if (
      isShared &&
      (await tx.connectorConnection.count({ where: { connectorKey: key, isShared, id: { not: row.id } } }))
    )
      throw conflict('A colleague already shares a mailbox. They have to stop sharing it first.');
    await tx.connectorConnection.update({ where: { id: row.id }, data: { isShared } });
    await addAudit(tx, ctx, isShared ? 'connector.shared' : 'connector.unshared', row.id, { connector: key });
  });
}

export async function requestSync(ctx: Ctx, key: string): Promise<void> {
  const { connector, row } = await ownConnection(ctx, key);
  if (!connector.capabilities.includes('sync')) throw invalid('This integration has nothing to sync');
  if (row.status === 'DISCONNECTED' || row.status === 'NOT_CONFIGURED') throw conflict('Connect it first');
  await ctx.db.$transaction((tx) => addEvent(tx, ctx, 'connector.sync', 'connection', row.id));
}

/** Erases the access in this transaction. Run the returned function afterwards, to tell the provider as well. */
export async function eraseAccess(tx: Tx, ctx: Ctx, row: ConnectorConnection): Promise<() => Promise<void>> {
  const connector = ctx.connectors.get(row.connectorKey);
  let secrets: Secrets = {};
  try {
    secrets = openSecrets(ctx, row);
  } catch {
    // The encryption key changed or the row is damaged. Erasing must work all the same.
  }
  const token = secrets.refreshToken ?? secrets.accessToken;
  // Shared settings stay, so it can be connected again. Everything that gives access goes.
  const kept = connector?.oauth ? withoutTokens(secrets) : {};
  await tx.connectorConnection.update({
    where: { id: row.id },
    data: {
      status: 'DISCONNECTED',
      isShared: false,
      secretsEncrypted: sealSecrets(ctx, row.id, kept),
      authExpiresAt: null,
      lastError: null,
    },
  });
  await addAudit(tx, ctx, 'connector.disconnected', row.id, { connector: row.connectorKey });
  return async () => {
    // Our copy is gone either way. Telling the provider is a courtesy that may fail.
    if (connector?.oauth && token && row.status !== 'DEMO')
      await revokeToken(ctx.http, connector.oauth, token).catch((error: unknown) => {
        if (!(error instanceof ProviderError)) throw error;
      });
  };
}

/**
 * Erases the access and, for a mailbox, every email that came through it. Can be repeated, which also removes
 * what an earlier attempt left. Turning off a colleague's account erases only the access: the emails on the
 * team's leads stay.
 */
export async function disconnect(ctx: Ctx, key: string): Promise<void> {
  const { connector, row } = await ownConnection(ctx, key);
  // First and by itself, so that access ends even if removing the mail fails.
  const hasAccess = row.status !== 'DISCONNECTED' || !!row.secretsEncrypted;
  const revoke = hasAccess ? await ctx.db.$transaction((tx) => eraseAccess(tx, ctx, row)) : null;
  try {
    if (connector.capabilities.includes('email')) await removeMail(ctx, key, row.id);
  } finally {
    await revoke?.();
  }
}

async function removeMail(ctx: Ctx, key: string, id: string): Promise<void> {
  const files = await ctx.db.$transaction(
    async (tx) => {
      const removed = await removeMailIn(tx, id);
      // Connecting again reads the recent mail from the beginning.
      await tx.connectorConnection.update({ where: { id }, data: { syncCursor: null } });
      if (removed.count > 0)
        await addAudit(tx, ctx, 'connector.emails_removed', id, { connector: key, count: removed.count });
      return removed.files;
    },
    // A full mailbox takes longer than the usual five seconds.
    { timeout: 60_000 },
  );
  await ctx.files.remove(files);
}
