// A whole studio on this computer that costs nothing: the real app, database, files and editor, with the stand-in for
// OpenRouter and a test sign-in. Run: TEST_DATABASE_URL=… pnpm exec tsx test/standin.ts, then the web app with
// NEXT_PUBLIC_GATEWAY_URL=http://localhost:3999 and NEXT_PUBLIC_E2E_FAKE_AUTH=1.
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { loadConfig } from '../src/config.js';
import { createStores } from '../src/db.js';
import { createPoster } from '../src/social/poster.js';
import { createSocial } from '../src/social/social.js';
import { createSocialStore } from '../src/social/store.js';
import { createCatalog } from '../src/studio/catalog.js';
import { downloadPublic } from '../src/studio/download.js';
import { FAL_MODELS, withFal } from '../src/studio/fal.js';
import { createMaker } from '../src/studio/maker.js';
import { createMedia } from '../src/studio/media.js';
import { createStudioStore } from '../src/studio/store.js';
import { createStudio } from '../src/studio/studio.js';
import { fakeGuard, fakeSafety, makeTestApp, silentLogger, TEST_USER_ID } from './fakes.js';
import { fakeOpenRouter, samples } from './openrouter.js';
import { setupTestDb } from './pg.js';
import { fakePostForMe } from './postforme.js';

const PORT = 3999;
const apiUrl = `http://localhost:${PORT}`;
const appUrl = 'http://app.libertino.localhost:3100';
const config = loadConfig({
  DATABASE_URL: 'postgres://unused', REDIS_URL: 'redis://unused', CLERK_ISSUER: 'https://clerk.test', DEEPINFRA_API_KEY: 'x', OPENROUTER_API_KEY: 'x',
  PUBLIC_API_URL: apiUrl, APP_URL: appUrl, ALLOWED_ORIGINS: appUrl, STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'whsec', NOWPAYMENTS_API_KEY: 'np', NOWPAYMENTS_IPN_SECRET: 'ipn',
});
const { sql, url } = await setupTestDb();
const store = createStudioStore(sql);
const media = createMedia(await mkdtemp(path.join(tmpdir(), 'libertino-standin-')));
await media.init();
// Real examples from the guides, so the screens look the way they do for people.
const guide = (file: string) => readFile(new URL(`../../web/public/guides/${file}`, import.meta.url));
const router = fakeOpenRouter({ ...samples(), picture: await guide('food-truck-tacos/result.webp'), video: await guide('paper-city/result.mp4'), voice: await guide('calm-narrator/result.mp3'), song: await guide('acid-jazz/result.mp3') });
const studio = createStudio({
  apiUrl, appUrl, catalog: createCatalog(router.fetch, Date.now, FAL_MODELS), maker: withFal(createMaker('x', router.fetch), 'x', router.fetch), media, store, guard: fakeGuard(), safety: fakeSafety(),
  download: downloadPublic, logger: silentLogger(), now: () => new Date(), card: true, crypto: true, pollMs: 200,
});
await store.purchase(await store.createCheckout(TEST_USER_ID, 'stripe', 10), TEST_USER_ID, 1000);
// A Creator plan with two accounts. Nothing is ever posted.
const pfm = fakePostForMe();
const socialPlans = createSocialStore(sql);
await createStores(url).billing.saveSubscription({ provider: 'stripe', externalId: 'sub_standin', userId: TEST_USER_ID, status: 'active', periodEnd: new Date(Date.now() + 20 * 86_400_000), cancelAtPeriodEnd: false, eventAt: new Date(), product: 'creator', extraAccounts: 0 });
const ref = await socialPlans.makeRef(TEST_USER_ID);
pfm.add(ref, 'instagram', 'corner.bakery');
pfm.add(ref, 'x', 'cornerbakery');
const social = createSocial({ poster: createPoster('x', pfm.fetch, 0), store: socialPlans, creation: (userId, id) => studio.wait(userId, id, 0), check: async () => {}, appUrl, card: true, logger: silentLogger(), now: () => new Date() });
const app = makeTestApp({
  social, socialPlans, config, studio, media, credits: store, connectAuth: { verify: async () => ({ userId: TEST_USER_ID }) },
  billingFetch: (async () => Response.json({ url: `${appUrl}/studio/credits?paid=1`, invoice_url: `${appUrl}/studio/credits?paid=1` })) as typeof fetch,
});
serve({ fetch: app.fetch, port: PORT }, () => process.stdout.write(`The stand-in studio is at ${apiUrl}\n`));
