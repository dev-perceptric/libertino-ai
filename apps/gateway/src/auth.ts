import { createHash } from 'node:crypto';
import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { createMiddleware } from 'hono/factory';
import type { MiddlewareHandler } from 'hono';

export type Authenticator = { verify(token: string): Promise<{ userId: string } | null> };

export type AuthEnv = { Variables: { userId: string } };

export type ClerkAuthOptions = {
  // Clerk's public signing keys (createRemoteJWKSet on <issuer>/.well-known/jwks.json in production).
  keys: JWTVerifyGetKey;
  issuer: string;
  // Sites allowed to use a token. Clerk puts the requesting page's origin in the azp claim.
  authorizedParties: string[];
};

// Clerk also signs tokens for apps someone has connected, such as ChatGPT. Those name the app in client_id and open
// only the studio's connection, never the chat or the account.
const isConnectToken = (payload: JWTPayload, type: string | undefined): boolean => payload.client_id !== undefined || type?.toLowerCase() === 'at+jwt';

// Checks a Clerk session token: RS256 signature from Clerk's keys, issuer, expiry, and the site it was made for.
export const createAuthenticator = ({ keys, issuer, authorizedParties }: ClerkAuthOptions): Authenticator => ({
  async verify(token) {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, keys, { algorithms: ['RS256'], issuer });
      if (isConnectToken(payload, protectedHeader.typ)) return null;
      if (typeof payload.sub !== 'string' || payload.sub === '') return null;
      if (typeof payload.azp === 'string' && !authorizedParties.includes(payload.azp)) return null;
      return { userId: payload.sub };
    } catch {
      return null;
    }
  },
});

const CONNECT_CACHE_MS = 60_000;
const CONNECT_CACHE_SIZE = 1000;
const USERINFO_TIMEOUT_MS = 10_000;

// Checks the token of a connected app. Clerk makes these either as signed tokens or as plain random ones, which only
// Clerk itself can vouch for; those answers are kept for a minute under the token's hash.
export const createConnectAuthenticator = (
  { keys, issuer }: Pick<ClerkAuthOptions, 'keys' | 'issuer'>, fetchImpl: typeof fetch = fetch, now: () => number = Date.now,
): Authenticator => {
  const known = new Map<string, { userId: string; until: number }>();

  const askClerk = async (token: string): Promise<string | null> => {
    const response = await fetchImpl(`${issuer}/oauth/userinfo`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(USERINFO_TIMEOUT_MS) });
    if (!response.ok) return null;
    const info = (await response.json()) as { sub?: unknown };
    return typeof info.sub === 'string' && info.sub !== '' ? info.sub : null;
  };

  return {
    async verify(token) {
      try {
        if (token.split('.').length === 3) {
          const { payload, protectedHeader } = await jwtVerify(token, keys, { algorithms: ['RS256'], issuer });
          return isConnectToken(payload, protectedHeader.typ) && typeof payload.sub === 'string' && payload.sub !== '' ? { userId: payload.sub } : null;
        }
        const key = createHash('sha256').update(token).digest('hex');
        const held = known.get(key);
        if (held && held.until > now()) return { userId: held.userId };
        const userId = await askClerk(token);
        if (!userId) return null;
        if (known.size >= CONNECT_CACHE_SIZE) known.clear();
        known.set(key, { userId, until: now() + CONNECT_CACHE_MS });
        return { userId };
      } catch {
        return null;
      }
    },
  };
};

export const bearerOf = (header: string | undefined): string => (header?.startsWith('Bearer ') ? header.slice(7).trim() : '');

export const requireAuth = (auth: Authenticator): MiddlewareHandler<AuthEnv> =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const token = bearerOf(c.req.header('authorization'));
    const identity = token ? await auth.verify(token) : null;
    if (!identity) return c.json({ error: 'unauthorized' }, 401);
    c.set('userId', identity.userId);
    await next();
  });
