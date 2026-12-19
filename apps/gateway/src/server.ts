import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';
import { createRemoteJWKSet } from 'jose';
import { createAuthenticator } from './auth.js';
import { createStores } from './db.js';
import { Redis } from 'ioredis';
import { createImageQuota, createQuotaGate, createSegmentLimiter, createVoiceLimiter } from './quota.js';
import { createImageGenerator } from './images.js';
import { createTranscriber } from './transcribe.js';
import { createGuard } from './guard.js';
import { createModelRouter } from './router.js';
import { createScribeAuth } from './scribe-auth.js';
import { createResendMailer, type Mailer } from './mail.js';
import { loadIcd10 } from './icd10.js';

const config = loadConfig(process.env);
const logger = createLogger();
const stores = createStores(config.databaseUrl);
const redis = new Redis(config.redisUrl);
const now = () => new Date();
// Without a Resend key, sign-up still answers but no email goes out, so nobody can confirm an address.
const noMail: Mailer = { send: async () => { throw new Error('email_off'); } };
const scribeMailer = config.scribe?.resendApiKey ? createResendMailer(config.scribe.resendApiKey, logger) : noMail;
const scribe = config.scribe
  ? createScribeAuth({
      databaseUrl: config.databaseUrl,
      secret: config.scribe.authSecret,
      apiUrl: config.billing.apiUrl,
      siteUrl: config.billing.siteUrl,
      mailer: scribeMailer,
      logger,
    })
  : null;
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
  billing: stores.billing,
  billingFetch: fetch,
  scribeAuth: scribe?.auth ?? null,
  segmentLimit: createSegmentLimiter(redis, now),
  noteCounts: stores.noteCounts,
  scribeBilling: stores.scribeBilling,
  // CMS billable codes for fiscal year 2026. See data/README.md for the yearly swap.
  icd10: loadIcd10(new URL('../data/icd10cm-codes-2026.txt.gz', import.meta.url)),
  scribeMailer,
});

// Last line of defence: log a code only (never the error text, which could hold request data) and keep serving.
process.on('unhandledRejection', () => logger.error({ msg: 'unhandled rejection', code: 'unhandled_rejection' }));

serve({ fetch: app.fetch, port: config.port });
logger.info({ msg: 'gateway listening' });
