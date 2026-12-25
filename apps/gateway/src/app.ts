import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_AUDIO_BYTES, SEALED_CHECK_HEADER, SEALED_REMAINING_HEADER } from '@libertino/contracts';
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
import { createAttestationRoute, createRouterAttestationRoute, createSealedChatRoute, createSealedStatusRoute, createSealedVoiceRoute } from './sealed.js';
import type { SealedHosts, SealedSpend, SealedUpstream } from './sealedUpstream.js';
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
// Sealing adds a little to every chunk.
const SEAL_ROOM = 1024 * 1024;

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
  // Safety checks the browser runs on sealed chats have their own counters.
  checkQuota: QuotaGate;
  // Sealed chat through Tinfoil. Null until TINFOIL_API_KEY is set; the app then chats the older way.
  sealed: { upstream: SealedUpstream; hosts: SealedHosts; spend: SealedSpend } | null;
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
      origin: deps.config.allowedOrigins,
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'Ehbp-Encapsulated-Key',
        'Tinfoil-SDK',
        'Tinfoil-SDK-Version',
        'X-Tinfoil-Enclave-Url',
        'X-Tinfoil-Model',
        SEALED_CHECK_HEADER,
      ],
      exposeHeaders: ['Ehbp-Response-Nonce', 'Tinfoil-Router-Host', SEALED_REMAINING_HEADER],
      maxAge: 600,
    }),
  );

  app.get('/healthz', (c) => c.json({ ok: true }));

  // Payment webhooks: no login, checked by signature instead.
  const webhookLimit = bodyLimit({ maxSize: WEBHOOK_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.post('/billing/stripe', webhookLimit, createStripeWebhook(deps));
  app.post('/billing/nowpayments', webhookLimit, createNowPaymentsWebhook(deps));

  app.use('/v1/*', requireAuth(deps.auth));
  // Once chats are sealed, the open routes close, so an old tab can't send a message in the clear by mistake.
  const onlyUnsealed: MiddlewareHandler = async (c, next) => (deps.sealed ? c.json({ error: 'sealed_only' }, 410) : next());
  app.use('/v1/chat', onlyUnsealed);
  app.use('/v1/transcribe', onlyUnsealed);
  app.post('/v1/chat', bodyLimit({ maxSize: CHAT_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createChatRoute(deps));
  app.get('/v1/billing/status', createStatusRoute(deps));
  app.post('/v1/billing/checkout', createCheckoutRoute(deps));
  app.post('/v1/billing/crypto', createCryptoRoute(deps));
  app.post('/v1/billing/portal', createPortalRoute(deps));
  app.post('/v1/images', bodyLimit({ maxSize: IMAGES_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createImagesRoute(deps));
  app.post('/v1/transcribe', bodyLimit({ maxSize: MAX_AUDIO_BYTES, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), createTranscribeRoute(deps));

  // Sealed chat. The status and the proofs are public; anything that costs money needs a login.
  const tooBig = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.get('/sealed/status', createSealedStatusRoute(deps));
  app.get('/sealed/router-attestation', createRouterAttestationRoute(deps));
  app.get('/sealed/.well-known/tinfoil-attestation', createAttestationRoute(deps));
  app.use('/sealed/v1/*', requireAuth(deps.auth));
  app.post('/sealed/v1/chat/completions', tooBig(CHAT_BODY_LIMIT + SEAL_ROOM), createSealedChatRoute(deps));
  app.post('/sealed/v1/audio/transcriptions', tooBig(MAX_AUDIO_BYTES + SEAL_ROOM), createSealedVoiceRoute(deps));

  return app;
};
