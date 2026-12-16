import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_AUDIO_BYTES } from '@libertino/contracts';
import { cors } from 'hono/cors';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { requireAuth, type Authenticator } from './auth.js';
import type { PlanStore, UsageStore, SafetyStore } from './db.js';
import type { QuotaGate } from './quota.js';
import type { Guard } from './guard.js';
import type { ModelRouter } from './router.js';
import { createChatRoute } from './chat.js';
import { createTranscribeRoute, type Transcriber, type VoiceLimiter } from './transcribe.js';

// Up to 8 photos of about 3 MB each, plus the words.
const CHAT_BODY_LIMIT = 30 * 1024 * 1024;

export type AppDeps = {
  config: Config;
  logger: Logger;
  now: () => Date;
  auth: Authenticator;
  plans: PlanStore;
  usage: UsageStore;
  safety: SafetyStore;
  quota: QuotaGate;
  guard: Guard;
  router: ModelRouter;
  transcriber: Transcriber;
  voiceLimit: VoiceLimiter;
};

export const createApp = (deps: AppDeps): Hono => {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    deps.logger.info({
      msg: 'request',
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - started),
    });
  });

  app.use(
    '*',
    cors({
      origin: deps.config.allowedOrigin,
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 600,
    }),
  );

  app.get('/healthz', (c) => c.json({ ok: true }));

  app.use('/v1/*', requireAuth(deps.auth));
  app.post('/v1/chat', bodyLimit({ maxSize: CHAT_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createChatRoute(deps));
  app.post('/v1/transcribe', bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createTranscribeRoute(deps));

  return app;
};
