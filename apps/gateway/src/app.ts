import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_AUDIO_BYTES, MAX_SEGMENT_BYTES } from '@libertino/contracts';
import { cors } from 'hono/cors';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { SCRIBE_AUTH_PATH, type ScribeAuth } from './scribe-auth.js';
import { createNoteRoute, createSegmentRoute, createUsageRoute, requireScribeUser } from './scribe-visits.js';
import { requireAuth, type Authenticator } from './auth.js';
import type { BillingStore, NoteCountStore, ScribeBillingStore, PlanStore, UsageStore, SafetyStore } from './db.js';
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
import {
  createAddMemberRoute,
  createRemoveMemberRoute,
  createScribeBillingRoute,
  createScribeCheckoutRoute,
  createScribePortalRoute,
  createTeamRoute,
} from './scribe-billing.js';
import type { Mailer } from './mail.js';
import type { Icd10 } from './icd10.js';
import { createCodeSearchRoute, createCodesRoute } from './scribe-codes.js';
import { createDocumentRoute, createFormFillRoute } from './scribe-documents.js';
import { createEditRoute, createEmRoute, createLearnRoute, createPrevisitRoute } from './scribe-assist.js';

// Up to 8 photos of about 3 MB each, plus the words.
const CHAT_BODY_LIMIT = 30 * 1024 * 1024;
const WEBHOOK_BODY_LIMIT = 1024 * 1024;
const IMAGES_BODY_LIMIT = 16 * 1024;
const AUTH_BODY_LIMIT = 16 * 1024;
// The transcript and the clinician's own notes, with room for JSON escapes.
const NOTE_BODY_LIMIT = 512 * 1024;

// Matches a password reset link's path, whose last part is a secret token:
// "/api/auth/reset-password/abc123" matches; "/api/auth/sign-in/email" does not.
// Try it: https://regex101.com/?regex=%5E(%5C%2Fapi%5C%2Fauth%5C%2Freset-password%5C%2F).%2B%24&testString=%2Fapi%2Fauth%2Freset-password%2Fabc123
const RESET_TOKEN_PATH = /^(\/api\/auth\/reset-password\/).+$/;

// The path as it goes into the log, with any secret token taken out.
const loggedPath = (path: string) => path.replace(RESET_TOKEN_PATH, '$1:token');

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
  // Scribe accounts. Null when BETTER_AUTH_SECRET is not set.
  scribeAuth: ScribeAuth | null;
  // Scribe visits: recorded parts per minute and day, and notes per month.
  segmentLimit: VoiceLimiter;
  noteCounts: NoteCountStore;
  // The CMS list of billable ICD-10-CM codes.
  icd10: Icd10;
  // Scribe Pro and Team plans, and Team seats.
  scribeBilling: ScribeBillingStore;
  // Team invites. Account emails go through Better Auth's own mailer.
  scribeMailer: Mailer;
};

export const createApp = (deps: AppDeps): Hono => {
  const app = new Hono();

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    deps.logger.info({
      msg: 'request',
      method: c.req.method,
      path: loggedPath(c.req.path),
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
      // Scribe logins ride on a cookie for api.libertino.chat, so the site's calls send credentials.
      credentials: true,
      maxAge: 600,
    }),
  );

  app.get('/healthz', (c) => c.json({ ok: true }));

  // Payment webhooks: no login, checked by signature instead.
  const webhookLimit = bodyLimit({ maxSize: WEBHOOK_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.post('/billing/stripe', webhookLimit, createStripeWebhook(deps));
  app.post('/billing/nowpayments', webhookLimit, createNowPaymentsWebhook(deps));

  // Scribe sign-up, sign-in, email checks and password resets.
  app.on(['GET', 'POST'], `${SCRIBE_AUTH_PATH}/*`, bodyLimit({ maxSize: AUTH_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) }), (c) => {
    if (!deps.scribeAuth) return c.json({ error: 'unavailable' }, 503);
    return deps.scribeAuth.handler(c.req.raw);
  });

  // Scribe visits, behind the scribe session cookie.
  const tooLarge = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.use('/scribe/*', requireScribeUser(deps));
  app.post('/scribe/transcribe', tooLarge(MAX_SEGMENT_BYTES), createSegmentRoute(deps));
  app.post('/scribe/note', tooLarge(NOTE_BODY_LIMIT), createNoteRoute(deps));
  app.get('/scribe/usage', createUsageRoute(deps));
  app.post('/scribe/codes', tooLarge(NOTE_BODY_LIMIT), createCodesRoute(deps));
  app.get('/scribe/codes/search', createCodeSearchRoute(deps));
  app.post('/scribe/document', tooLarge(NOTE_BODY_LIMIT), createDocumentRoute(deps));
  app.post('/scribe/form-fill', tooLarge(NOTE_BODY_LIMIT), createFormFillRoute(deps));
  app.post('/scribe/edit', tooLarge(NOTE_BODY_LIMIT), createEditRoute(deps));
  app.post('/scribe/learn', tooLarge(NOTE_BODY_LIMIT), createLearnRoute(deps));
  app.post('/scribe/previsit', tooLarge(NOTE_BODY_LIMIT), createPrevisitRoute(deps));
  app.post('/scribe/em', tooLarge(NOTE_BODY_LIMIT), createEmRoute(deps));
  const smallBody = tooLarge(AUTH_BODY_LIMIT);
  app.get('/scribe/billing', createScribeBillingRoute(deps));
  app.post('/scribe/billing/checkout', smallBody, createScribeCheckoutRoute(deps));
  app.post('/scribe/billing/portal', smallBody, createScribePortalRoute(deps));
  app.get('/scribe/team', createTeamRoute(deps));
  app.post('/scribe/team/members', smallBody, createAddMemberRoute(deps));
  app.post('/scribe/team/members/remove', smallBody, createRemoveMemberRoute(deps));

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
