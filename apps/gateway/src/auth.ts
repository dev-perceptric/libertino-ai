import { jwtVerify, type JWTVerifyGetKey } from 'jose';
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

// Checks a Clerk session token: RS256 signature from Clerk's keys, issuer, expiry, and the site it was made for.
export const createAuthenticator = ({ keys, issuer, authorizedParties }: ClerkAuthOptions): Authenticator => ({
  async verify(token) {
    try {
      const { payload } = await jwtVerify(token, keys, { algorithms: ['RS256'], issuer });
      if (typeof payload.sub !== 'string' || payload.sub === '') return null;
      if (typeof payload.azp === 'string' && !authorizedParties.includes(payload.azp)) return null;
      return { userId: payload.sub };
    } catch {
      return null;
    }
  },
});

export const requireAuth = (auth: Authenticator): MiddlewareHandler<AuthEnv> =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const identity = token ? await auth.verify(token) : null;
    if (!identity) return c.json({ error: 'unauthorized' }, 401);
    c.set('userId', identity.userId);
    await next();
  });
