// Adds the credit packs and the refund notice address to App Store Connect. Run it on your own computer:
//   node apps/mobile/scripts/app-store-setup.mjs
// It reads your App Store Connect API key from ~/Downloads and signs in to Apple with it. The key stays on your computer.
// Running it again is fine: packs that exist are kept, and their price and countries are set again.
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

const API = process.env.APP_STORE_API ?? 'https://api.appstoreconnect.apple.com';
const KEY_FOLDER = process.env.APP_STORE_KEY_FOLDER ?? join(homedir(), 'Downloads');
const BUNDLE_ID = 'chat.libertino.app';
const NOTICES = 'https://api.libertino.chat/billing/apple';
const BASE = 'USA';
// The ids match APPLE_PRODUCTS in packages/contracts/src/studio.ts.
const PACKS = [
  { productId: 'chat.libertino.credits.500', name: '500 credits', price: '4.99' },
  { productId: 'chat.libertino.credits.1000', name: '1,000 credits', price: '9.99' },
  { productId: 'chat.libertino.credits.2500', name: '2,500 credits', price: '24.99' },
  { productId: 'chat.libertino.credits.5000', name: '5,000 credits', price: '49.99' },
];
const DESCRIPTION = 'For pictures, videos, voices and songs';
const REVIEW_NOTE = 'Credits pay for the pictures, videos, voices and songs a person makes in the app. They don’t expire.';
const KEY_NAME = /^AuthKey_([A-Z0-9]+)\.p8$/;
const TOKEN_SECONDS = 15 * 60;

const stop = (words) => { console.error(`\n${words}`); process.exit(1); };
const base64 = (value) => Buffer.from(value).toString('base64url');

function newestKey() {
  const found = readdirSync(KEY_FOLDER).filter((f) => KEY_NAME.test(f))
    .map((f) => ({ path: join(KEY_FOLDER, f), id: KEY_NAME.exec(f)[1] }))
    .sort((a, b) => statSync(b.path).mtimeMs - statSync(a.path).mtimeMs);
  if (!found[0]) stop(`There’s no AuthKey_….p8 file in ${KEY_FOLDER} yet. Download your App Store Connect API key, then run this again.`);
  return found[0];
}

function tokenFor(key, issuer) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64(JSON.stringify({ alg: 'ES256', kid: key.id, typ: 'JWT' }))}.${base64(JSON.stringify({ iss: issuer, iat: now, exp: now + TOKEN_SECONDS, aud: 'appstoreconnect-v1' }))}`;
  const signature = sign('sha256', Buffer.from(body), { key: createPrivateKey(readFileSync(key.path)), dsaEncoding: 'ieee-p1363' });
  return `${body}.${signature.toString('base64url')}`;
}

const key = newestKey();
console.log(`Using the key ${key.id} from ${KEY_FOLDER}`);
let issuer = process.argv[2];
if (!issuer) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  issuer = await ask.question('Paste the Issuer ID shown above your keys in App Store Connect: ');
  ask.close();
}
const token = tokenFor(key, issuer.trim());

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const answer = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (res.ok) return answer;
  if (res.status === 401) stop('Apple didn’t accept the key. Please check that the Issuer ID is right, and that the newest AuthKey file in Downloads is your App Store Connect API key.');
  if (res.status === 403) stop(`Apple says this key isn’t allowed to do that. It needs the App Manager or Admin role, and any new agreements in App Store Connect need to be accepted first.\n${answer.errors?.[0]?.detail ?? ''}`);
  stop(`Apple answered ${res.status} to ${method} ${path.split('?')[0]}:\n${(answer.errors ?? []).map((e) => `- ${e.detail ?? e.title}`).join('\n')}`);
}
const link = (type, id) => ({ data: { type, id } });

const app = (await call('GET', `/v1/apps?filter[bundleId]=${BUNDLE_ID}`)).data.find((a) => a.attributes.bundleId === BUNDLE_ID);
if (!app) stop(`This key’s team has no app with the bundle ID ${BUNDLE_ID}.`);
console.log(`Found ${app.attributes.name}`);

const existing = (await call('GET', `/v1/apps/${app.id}/inAppPurchasesV2?limit=200`)).data;
const territories = (await call('GET', '/v1/territories?limit=200')).data.map(({ id }) => ({ type: 'territories', id }));

for (const pack of PACKS) {
  const before = existing.find((p) => p.attributes.productId === pack.productId);
  const { id } = before ?? (await call('POST', '/v2/inAppPurchases', { data: {
    type: 'inAppPurchases', attributes: { name: pack.name, productId: pack.productId, inAppPurchaseType: 'CONSUMABLE', reviewNote: REVIEW_NOTE },
    relationships: { app: link('apps', app.id) },
  } })).data;

  const words = (await call('GET', `/v2/inAppPurchases/${id}/inAppPurchaseLocalizations?limit=200`)).data;
  if (!words.some((w) => w.attributes.locale === 'en-US')) await call('POST', '/v1/inAppPurchaseLocalizations', { data: {
    type: 'inAppPurchaseLocalizations', attributes: { name: pack.name, locale: 'en-US', description: DESCRIPTION },
    relationships: { inAppPurchaseV2: link('inAppPurchases', id) },
  } });

  await call('POST', '/v1/inAppPurchaseAvailabilities', { data: {
    type: 'inAppPurchaseAvailabilities', attributes: { availableInNewTerritories: true },
    relationships: { inAppPurchase: link('inAppPurchases', id), availableTerritories: { data: territories } },
  } });

  const points = (await call('GET', `/v2/inAppPurchases/${id}/pricePoints?filter[territory]=${BASE}&limit=8000`)).data;
  const point = points.find((p) => Number(p.attributes.customerPrice) === Number(pack.price));
  if (!point) stop(`Apple doesn’t list a price of $${pack.price} for ${pack.name}.`);
  // Apple works out the price for every other country from this one.
  const price = '${price}';
  await call('POST', '/v1/inAppPurchasePriceSchedules', {
    data: { type: 'inAppPurchasePriceSchedules', relationships: { inAppPurchase: link('inAppPurchases', id), baseTerritory: link('territories', BASE), manualPrices: { data: [{ type: 'inAppPurchasePrices', id: price }] } } },
    included: [{ type: 'inAppPurchasePrices', id: price, attributes: { startDate: null }, relationships: { inAppPurchaseV2: link('inAppPurchases', id), inAppPurchasePricePoint: link('inAppPurchasePricePoints', point.id) } }],
  });
  console.log(`✓ ${pack.name}, $${pack.price}${before ? ' (it was already there)' : ''}`);
}

await call('PATCH', `/v1/apps/${app.id}`, { data: { type: 'apps', id: app.id, attributes: {
  subscriptionStatusUrl: NOTICES, subscriptionStatusUrlVersion: 'V2', subscriptionStatusUrlForSandbox: NOTICES, subscriptionStatusUrlVersionForSandbox: 'V2',
} } });
console.log('✓ Refund notices go to Libertino’s server');
console.log('\nAll done. Each pack still needs one screenshot before you send the app to review.');
