import { serve } from '@hono/node-server';
import { createAppleReceipts } from './apple.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';
import { createRemoteJWKSet } from 'jose';
import { createAuthenticator, createConnectAuthenticator } from './auth.js';
import { createStores } from './db.js';
import { Redis } from 'ioredis';
import { createCheckQuota, createImageQuota, createQuotaGate, createVoiceLimiter } from './quota.js';
import { createImageGenerator } from './images.js';
import { createTranscriber } from './transcribe.js';
import { createGuard } from './guard.js';
import { createModelRouter } from './router.js';
import { createSealedHosts, createSealedSpend, createSealedUpstream } from './sealedUpstream.js';
import { createCatalog } from './studio/catalog.js';
import { downloadPublic } from './studio/download.js';
import { FAL_MODELS, withFal } from './studio/fal.js';
import { createMaker } from './studio/maker.js';
import { createMedia } from './studio/media.js';
import { createStudio } from './studio/studio.js';
import { createPoster } from './social/poster.js';
import { createSocial } from './social/social.js';

const config = loadConfig(process.env);
const logger = createLogger();
const stores = createStores(config.databaseUrl);
const redis = new Redis(config.redisUrl);
const now = () => new Date();
const keys = createRemoteJWKSet(new URL(`${config.clerkIssuer}/.well-known/jwks.json`));
const guard = createGuard(config);

const media = config.studio ? createMedia(config.studio.mediaDir) : null;
const studio = config.studio && media
  ? createStudio({
      apiUrl: config.billing.apiUrl, appUrl: config.billing.appUrl, media, store: stores.studio, guard,
      catalog: createCatalog(fetch, Date.now, config.studio.falKey ? FAL_MODELS : []), maker: withFal(createMaker(config.studio.apiKey), config.studio.falKey),
      safety: stores.safety, download: downloadPublic, logger, now, card: Boolean(config.billing.stripe), crypto: Boolean(config.billing.nowpayments),
    })
  : null;

const social = config.social && studio
  ? createSocial({
      poster: createPoster(config.social.apiKey), store: stores.social, creation: (userId, id) => studio.wait(userId, id, 0), check: studio.checkWords,
      appUrl: config.billing.appUrl, card: Boolean(config.billing.stripe), logger, now,
    })
  : null;

const app = createApp({
  config,
  logger,
  now,
  auth: createAuthenticator({
    keys,
    issuer: config.clerkIssuer,
    authorizedParties: config.allowedOrigins,
  }),
  plans: stores.plans,
  usage: stores.usage,
  safety: stores.safety,
  quota: createQuotaGate(redis, now),
  imageQuota: createImageQuota(redis, now),
  images: createImageGenerator(config),
  guard,
  router: createModelRouter(config),
  transcriber: createTranscriber(config),
  voiceLimit: createVoiceLimiter(redis, now),
  checkQuota: createCheckQuota(redis, now),
  sealed: config.tinfoilApiKey
    ? { upstream: createSealedUpstream({ apiKey: config.tinfoilApiKey }), hosts: createSealedHosts(redis), spend: createSealedSpend(redis, now) }
    : null,
  billing: stores.billing,
  billingFetch: fetch,
  credits: stores.studio,
  apple: createAppleReceipts(),
  accounts: stores.accounts,
  connectAuth: createConnectAuthenticator({ keys, issuer: config.clerkIssuer }),
  studio,
  media,
  socialPlans: stores.social,
  social,
});

// Last line of defence: log a code only (never the error text, which could hold request data) and keep serving.
process.on('unhandledRejection', () => logger.error({ msg: 'unhandled rejection', code: 'unhandled_rejection' }));

if (studio) {
  const quietly = (code: string, work: () => Promise<unknown>) => work().catch(() => logger.error({ msg: 'studio', code }));
  const TIDY_MS = 60 * 60 * 1000;
  await quietly('resume_failed', () => studio.resume());
  void quietly('models_failed', () => studio.models());
  void quietly('tidy_failed', () => studio.tidy());
  setInterval(() => void quietly('tidy_failed', () => studio.tidy()), TIDY_MS).unref();
  if (social) setInterval(() => void quietly('social_tidy_failed', () => social.tidy()), TIDY_MS).unref();
}

serve({ fetch: app.fetch, port: config.port });
logger.info({ msg: 'gateway listening' });
