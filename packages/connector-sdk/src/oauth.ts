import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ProviderError, type Http } from './http';

/** OAuth 2.0 with PKCE. */
export interface OAuthSettings {
  /** Whose app signs people in. The CRM reads its ID and secret from the server's settings. */
  provider: 'google';
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  scopes: string[];
  /** Extra parameters for the consent page. */
  params?: Record<string, string>;
}
export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
}
export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}
export type OAuthApps = Partial<Record<OAuthSettings['provider'], OAuthClient>>;

/** Used by every Google connector. `consent` makes Google send a refresh token each time. */
export const googleOAuth = (scopes: string[]): OAuthSettings => ({
  provider: 'google',
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
  scopes,
  params: { access_type: 'offline', prompt: 'consent' },
});

export const newVerifier = () => randomBytes(32).toString('base64url');

export function authorizeUrl(
  oauth: OAuthSettings,
  input: { clientId: string; redirectUri: string; state: string; verifier: string },
): string {
  const url = new URL(oauth.authorizeUrl);
  url.search = new URLSearchParams({
    ...oauth.params,
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: oauth.scopes.join(' '),
    state: input.state,
    code_challenge: createHash('sha256').update(input.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  return url.href;
}

const tokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.coerce.number().positive().optional(),
  scope: z.string().optional(),
});
async function requestTokens(http: Http, oauth: OAuthSettings, form: Record<string, string>) {
  try {
    const t = await http(oauth.tokenUrl, { method: 'POST', schema: tokenAnswer, form });
    return {
      scope: t.scope,
      tokens: {
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        expiresAt: t.expires_in ? new Date(Date.now() + t.expires_in * 1000) : undefined,
      },
    };
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'rejected') {
      const reason = z.object({ error: z.string() }).safeParse(error.details.body).data?.error;
      if (reason === 'invalid_client')
        throw new ProviderError('auth', 'The Google client ID or secret on the server is wrong');
      throw new ProviderError('auth', 'Access expired or was removed. Connect again.');
    }
    throw error;
  }
}

export async function exchangeCode(
  http: Http,
  oauth: OAuthSettings,
  input: OAuthClient & { code: string; verifier: string; redirectUri: string },
): Promise<Tokens> {
  const { tokens, scope } = await requestTokens(http, oauth, {
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  // People can untick single permissions on Google's page.
  const granted = scope?.split(' ');
  if (granted && oauth.scopes.some((s) => !granted.includes(s)))
    throw new ProviderError('auth', 'Some of the requested access was not given. Connect again and accept all of it.');
  return tokens;
}

export async function refreshTokens(
  http: Http,
  oauth: OAuthSettings,
  input: OAuthClient & { refreshToken: string },
): Promise<Tokens> {
  const { tokens } = await requestTokens(http, oauth, {
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  return { ...tokens, refreshToken: tokens.refreshToken ?? input.refreshToken };
}

export const revokeToken = (http: Http, oauth: OAuthSettings, token: string) =>
  oauth.revokeUrl
    ? http(oauth.revokeUrl, { method: 'POST', schema: z.unknown(), form: { token } }).then(() => undefined)
    : Promise.resolve();
