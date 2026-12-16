import { jwtVerify } from 'jose';
import { createMiddleware } from 'hono/factory';
import type { MiddlewareHandler } from 'hono';

export type Authenticator = { verify(token: string): Promise<{ userId: string } | null> };

export type AuthEnv = { Variables: { userId: string } };

export const createAuthenticator = (secret: string): Authenticator => {
  const key = new TextEncoder().encode(secret);
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], audience: 'authenticated' });
        if (typeof payload.sub !== 'string' || payload.sub === '' || payload.role !== 'authenticated') return null;
        return { userId: payload.sub };
      } catch {
        return null;
      }
    },
  };
};

export const requireAuth = (auth: Authenticator): MiddlewareHandler<AuthEnv> =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const identity = token ? await auth.verify(token) : null;
    if (!identity) return c.json({ error: 'unauthorized' }, 401);
    c.set('userId', identity.userId);
    await next();
  });
