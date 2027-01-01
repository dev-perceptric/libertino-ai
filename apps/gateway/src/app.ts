import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_AUDIO_BYTES, SEALED_CHECK_HEADER, SEALED_REMAINING_HEADER } from '@libertino/contracts';
import { cors } from 'hono/cors';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { createDeleteAccountRoute, type AccountStore } from './account.js';
import { createAppleReceiptRoute, createAppleWebhook, type AppleReceipts } from './apple.js';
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
import type { StudioStore } from './studio/store.js';
import type { Studio } from './studio/studio.js';
import { MAX_UPLOAD_BYTES } from './studio/studio.js';
import type { Media } from './studio/media.js';
import { createApplePlanRoute, createCancelPostRoute, createChangePostRoute, createConnectAccountRoute, createDisconnectRoute, createPostRoute, createSocialPlanRoute, createSocialPostsRoute, createSocialRoute } from './social/routes.js';
import type { Social } from './social/social.js';
import type { SocialStore } from './social/store.js';
import { createCreditHistoryRoute, createFileRoute, createGalleryRoute, createRemoveRoute, createStudioInfoRoute, createUploadRoute } from './studio/routes.js';
import { createCreationRoute, createMakeRoute, createModelsRoute, createQuoteRoute } from './studio/make.js';
import { createMcpRoute, createMetadataRoute, RESOURCE_METADATA_PATH } from './studio/mcp.js';
import {
  createCheckoutRoute,
  createCreditsRoute,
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
const MAKE_BODY_LIMIT = 64 * 1024;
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
  // Credits, and everything made with them.
  credits: StudioStore;
  // Checks payments made in the iPhone app.
  apple: AppleReceipts;
  accounts: AccountStore;
  // Checks the tokens of connected apps such as ChatGPT and Claude.
  connectAuth: Authenticator;
  // Null until OPENROUTER_API_KEY is set.
  studio: Studio | null;
  media: Media | null;
  // Who has a social plan, and posting itself. Posting is null until POST_FOR_ME_API_KEY is set.
  socialPlans: Pick<SocialStore, 'plan'>;
  social: Social | null;
};

// A file's name is the only key to it, so it never reaches the log.
const loggedPath = (path: string): string => (path.startsWith('/files/') ? '/files/*' : path);
// Any app may connect: these addresses use a token of their own and no cookies.
const OPEN_TO_ALL = ['/mcp', RESOURCE_METADATA_PATH];
const isOpen = (path: string): boolean => OPEN_TO_ALL.some((open) => path === open || path.startsWith(`${open}/`));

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

  const forApps = cors({ origin: '*', allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'], exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'], maxAge: 600 });
  const forPages = cors({
    origin: deps.config.allowedOrigins,
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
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
  });
  app.use('*', (c, next) => (isOpen(c.req.path) ? forApps : forPages)(c, next));

  app.get('/healthz', (c) => c.json({ ok: true }));

  // Payment webhooks: no login, checked by signature instead.
  const webhookLimit = bodyLimit({ maxSize: WEBHOOK_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.post('/billing/stripe', webhookLimit, createStripeWebhook(deps));
  app.post('/billing/nowpayments', webhookLimit, createNowPaymentsWebhook(deps));
  app.post('/billing/apple', webhookLimit, createAppleWebhook(deps));

  app.use('/v1/*', requireAuth(deps.auth));
  // The private chat has closed: nothing on it answers, and its Pro plan can't be bought.
  const onlyWithChat: MiddlewareHandler = async (c, next) => (deps.config.chatOpen ? next() : c.json({ error: 'chat_closed' }, 410));
  for (const path of ['/v1/chat', '/v1/images', '/v1/transcribe', '/v1/billing/checkout', '/v1/billing/crypto', '/sealed/*']) app.use(path, onlyWithChat);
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

  // The studio: the page's side, the file links, and the connection for ChatGPT, Claude and other apps.
  app.get('/v1/studio', createStudioInfoRoute(deps));
  app.get('/v1/studio/creations', createGalleryRoute(deps));
  app.delete('/v1/studio/creations/:id', createRemoveRoute(deps));
  // Making things from the phone app. Chats do it through /mcp.
  const makeLimit = bodyLimit({ maxSize: MAKE_BODY_LIMIT, onError: (c) => c.json({ error: 'invalid_request' }, 413) });
  app.get('/v1/studio/models', createModelsRoute(deps));
  app.post('/v1/studio/quote', makeLimit, createQuoteRoute(deps));
  app.post('/v1/studio/creations', makeLimit, createMakeRoute(deps));
  app.get('/v1/studio/creations/:id', createCreationRoute(deps));
  app.post('/v1/studio/upload', bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => c.json({ error: 'too_big' }, 413) }), createUploadRoute(deps));
  app.get('/v1/studio/credits', createCreditHistoryRoute(deps));
  app.post('/v1/studio/credits', createCreditsRoute(deps));
  app.post('/v1/studio/credits/apple', makeLimit, createAppleReceiptRoute(deps));
  app.delete('/v1/account', createDeleteAccountRoute(deps));
  app.get('/v1/social', createSocialRoute(deps));
  app.get('/v1/social/posts', createSocialPostsRoute(deps));
  app.post('/v1/social/posts', makeLimit, createPostRoute(deps));
  app.post('/v1/social/plan', createSocialPlanRoute(deps));
  app.post('/v1/social/plan/apple', makeLimit, createApplePlanRoute(deps));
  app.post('/v1/social/connect', createConnectAccountRoute(deps));
  app.delete('/v1/social/accounts/:id', createDisconnectRoute(deps));
  app.patch('/v1/social/posts/:id', makeLimit, createChangePostRoute(deps));
  app.delete('/v1/social/posts/:id', createCancelPostRoute(deps));
  if (deps.media) app.get('/files/:name', createFileRoute(deps.media));
  const metadata = createMetadataRoute(deps);
  app.get(RESOURCE_METADATA_PATH, metadata);
  app.get(`${RESOURCE_METADATA_PATH}/mcp`, metadata);
  app.all('/mcp', createMcpRoute(deps));
  // The one listed in Claude's directory, without the tools that make things with AI.
  app.get(`${RESOURCE_METADATA_PATH}/mcp/social`, createMetadataRoute(deps, 'social'));
  app.all('/mcp/social', createMcpRoute(deps, 'social'));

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
