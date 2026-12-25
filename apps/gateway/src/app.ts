import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_AUDIO_BYTES } from '@libertino/contracts';
import { cors } from 'hono/cors';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { requireAuth, type Authenticator } from './auth.js';
import type { BillingStore, PlanStore, UsageStore, SafetyStore } from './db.js';
import type { QuotaGate } from './quota.js';
import { createImagesRoute, type ImageGenerator } from './images.js';
import type { Guard } from './guard.js';
import type { ModelRouter } from './router.js';
import { createChatRoute } from './chat.js';
import { createTranscribeRoute, type Transcriber, type VoiceLimiter } from './transcribe.js';
import {
  createCheckoutRoute,
  createCryptoRoute,
  createNowPaymentsWebhook,
  createPortalRoute,
  createStatusRoute,
  createStripeWebhook,
} from './billing.js';

// Up to 8 photos of about 3 MB each, plus the words.
const CHAT_BODY_LIMIT = 30 * 1024 * 1024;
const WEBHOOK_BODY_LIMIT = 1024 * 1024;
const IMAGES_BODY_LIMIT = 16 * 1024;

export type AppDeps = {
  config: Config;
  logger: Logger;
  now: () => Date;
  auth: Authenticator;
  plans: PlanStore;
  usage: UsageStore;
  safety: SafetyStore;
  quota: QuotaGate;
  // Pictures have their own daily and per-minute counters.
  imageQuota: QuotaGate;
  images: ImageGenerator;
  guard: Guard;
  router: ModelRouter;
  transcriber: Transcriber;
  voiceLimit: VoiceLimiter;
  billing: BillingStore;
  // Calls to Stripe and NOWPayments.
  billingFetch: typeof fetch;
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

  // Payment webhooks: no login, checked by signature instead.
  const webhookLimit = bodyLimit({ maxSize: WEBHOOK_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.post('/billing/stripe', webhookLimit, createStripeWebhook(deps));
  app.post('/billing/nowpayments', webhookLimit, createNowPaymentsWebhook(deps));

  app.use('/v1/*', requireAuth(deps.auth));
  app.post('/v1/chat', bodyLimit({ maxSize: CHAT_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createChatRoute(deps));
  app.get('/v1/billing/status', createStatusRoute(deps));
  app.post('/v1/billing/checkout', createCheckoutRoute(deps));
  app.post('/v1/billing/crypto', createCryptoRoute(deps));
  app.post('/v1/billing/portal', createPortalRoute(deps));
  app.post('/v1/images', bodyLimit({ maxSize: IMAGES_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createImagesRoute(deps));
  app.post('/v1/transcribe', bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createTranscribeRoute(deps));

  return app;
};
