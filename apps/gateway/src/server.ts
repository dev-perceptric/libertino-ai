import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';
import { createRemoteJWKSet } from 'jose';
import { createAuthenticator } from './auth.js';
import { createStores } from './db.js';
import { Redis } from 'ioredis';
import { createCheckQuota, createImageQuota, createQuotaGate, createVoiceLimiter } from './quota.js';
import { createImageGenerator } from './images.js';
import { createTranscriber } from './transcribe.js';
import { createGuard } from './guard.js';
import { createModelRouter } from './router.js';
import { createSealedHosts, createSealedSpend, createSealedUpstream } from './sealedUpstream.js';

const config = loadConfig(process.env);
const logger = createLogger();
const stores = createStores(config.databaseUrl);
const redis = new Redis(config.redisUrl);
const now = () => new Date();
const app = createApp({
  config,
  logger,
  now,
  auth: createAuthenticator({
    keys: createRemoteJWKSet(new URL(`${config.clerkIssuer}/.well-known/jwks.json`)),
    issuer: config.clerkIssuer,
    authorizedParties: [config.allowedOrigin],
  }),
  plans: stores.plans,
  usage: stores.usage,
  safety: stores.safety,
  quota: createQuotaGate(redis, now),
  imageQuota: createImageQuota(redis, now),
  images: createImageGenerator(config),
  guard: createGuard(config),
  router: createModelRouter(config),
  transcriber: createTranscriber(config),
  voiceLimit: createVoiceLimiter(redis, now),
  checkQuota: createCheckQuota(redis, now),
  sealed: config.tinfoilApiKey
    ? { upstream: createSealedUpstream({ apiKey: config.tinfoilApiKey }), hosts: createSealedHosts(redis), spend: createSealedSpend(redis, now) }
    : null,
  billing: stores.billing,
  billingFetch: fetch,
});

// Last line of defence: log a code only (never the error text, which could hold request data) and keep serving.
process.on('unhandledRejection', () => logger.error({ msg: 'unhandled rejection', code: 'unhandled_rejection' }));

serve({ fetch: app.fetch, port: config.port });
logger.info({ msg: 'gateway listening' });
