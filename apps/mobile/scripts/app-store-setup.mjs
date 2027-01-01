// Gets Libertino ready for App Review in App Store Connect: the credit packs, the plans, the address for Apple's notices,
// and the whole store listing (app-store-listing.mjs). Sending it to review stays with you. Run it on your own computer:
//   node apps/mobile/scripts/app-store-setup.mjs
// It reads your App Store Connect API key from ~/Downloads and signs in to Apple with it. The key stays on your computer.
// Running it again is fine: what exists is kept. Packs get their price and countries set again, and plans only get the
// prices they're missing, because a new price on a plan would reach people who already pay for it.
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { prepareListing } from './app-store-listing.mjs';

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
// The ids match APPLE_PLANS in packages/contracts/src/social.ts. Level 1 is the higher plan, so moving there starts right away.
const GROUP = 'Libertino plans';
const PLANS = [
  { productId: 'chat.libertino.plans.agency', name: 'Agency', price: '58.99', level: 1, accounts: 30 },
  { productId: 'chat.libertino.plans.creator', name: 'Creator', price: '28.99', level: 2, accounts: 5 },
];
const AT_ONCE = 5;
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
async function ask(question) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await lines.question(question)).trim();
  lines.close();
  return answer || ask(question);
}
const issuer = process.argv[2] ?? (await ask('Paste the Issuer ID shown above your keys in App Store Connect: '));
// Apple's passes last a few minutes, and this can take longer than one.
const RENEW_MS = (TOKEN_SECONDS / 2) * 1000;
let pass = { token: '', until: 0 };
const token = () => {
  if (Date.now() > pass.until) pass = { token: tokenFor(key, issuer.trim()), until: Date.now() + RENEW_MS };
  return pass.token;
};

async function call(method, path, body, canBeMissing = false) {
  const res = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const answer = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (res.ok) return answer;
  if (canBeMissing && res.status === 404) return null;
  if (res.status === 401) stop('Apple didn’t accept the key. Please check that the Issuer ID is right, and that the newest AuthKey file in Downloads is your App Store Connect API key.');
  if (res.status === 403) stop(`Apple says this key isn’t allowed to do that. It needs the App Manager or Admin role, and any new agreements in App Store Connect need to be accepted first.\n${answer.errors?.[0]?.detail ?? ''}`);
  stop(`Apple answered ${res.status} to ${method} ${path.split('?')[0]}:\n${(answer.errors ?? []).map((e) => `- ${e.detail ?? e.title}`).join('\n')}`);
}
const link = (type, id) => ({ data: { type, id } });

const app = (await call('GET', `/v1/apps?filter[bundleId]=${BUNDLE_ID}`)).data.find((a) => a.attributes.bundleId === BUNDLE_ID);
if (!app) stop(`This key’s team has no app with the bundle ID ${BUNDLE_ID}.`);
console.log(`Found ${app.attributes.name}`);

const existing = (await call('GET', `/v1/apps/${app.id}/inAppPurchasesV2?limit=200`)).data;
const packIds = [];
const planIds = [];
const territories = (await call('GET', '/v1/territories?limit=200')).data.map(({ id }) => ({ type: 'territories', id }));

for (const pack of PACKS) {
  const before = existing.find((p) => p.attributes.productId === pack.productId);
  const { id } = before ?? (await call('POST', '/v2/inAppPurchases', { data: {
    type: 'inAppPurchases', attributes: { name: pack.name, productId: pack.productId, inAppPurchaseType: 'CONSUMABLE', reviewNote: REVIEW_NOTE },
    relationships: { app: link('apps', app.id) },
  } })).data;

  packIds.push(id);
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

const groups = (await call('GET', `/v1/apps/${app.id}/subscriptionGroups?limit=200`)).data;
const group = groups.find((g) => g.attributes.referenceName === GROUP) ?? (await call('POST', '/v1/subscriptionGroups', { data: {
  type: 'subscriptionGroups', attributes: { referenceName: GROUP }, relationships: { app: link('apps', app.id) },
} })).data;
const groupWords = (await call('GET', `/v1/subscriptionGroups/${group.id}/subscriptionGroupLocalizations?limit=200`)).data;
if (!groupWords.some((w) => w.attributes.locale === 'en-US')) await call('POST', '/v1/subscriptionGroupLocalizations', { data: {
  type: 'subscriptionGroupLocalizations', attributes: { name: GROUP, locale: 'en-US' }, relationships: { subscriptionGroup: link('subscriptionGroups', group.id) },
} });
const plansNow = (await call('GET', `/v1/subscriptionGroups/${group.id}/subscriptions?limit=200`)).data;

for (const plan of PLANS) {
  const before = plansNow.find((p) => p.attributes.productId === plan.productId);
  const { id } = before ?? (await call('POST', '/v1/subscriptions', { data: {
    type: 'subscriptions', relationships: { group: link('subscriptionGroups', group.id) },
    attributes: { name: plan.name, productId: plan.productId, subscriptionPeriod: 'ONE_MONTH', groupLevel: plan.level, familySharable: false, reviewNote: `Lets a person connect ${plan.accounts} of their own social accounts and post to them from the Social page, which opens from the menu at the top left.` },
  } })).data;
  planIds.push(id);
  const sub = { subscription: link('subscriptions', id) };

  const words = (await call('GET', `/v1/subscriptions/${id}/subscriptionLocalizations?limit=200`)).data;
  if (!words.some((w) => w.attributes.locale === 'en-US')) await call('POST', '/v1/subscriptionLocalizations', { data: {
    type: 'subscriptionLocalizations', attributes: { name: plan.name, locale: 'en-US', description: `Post to ${plan.accounts} social accounts` }, relationships: sub,
  } });
  await call('POST', '/v1/subscriptionAvailabilities', { data: {
    type: 'subscriptionAvailabilities', attributes: { availableInNewTerritories: true }, relationships: { ...sub, availableTerritories: { data: territories } },
  } });

  // A plan needs its price set country by country. Apple suggests the matching price for each.
  const priced = new Set((await call('GET', `/v1/subscriptions/${id}/prices?include=territory&limit=200`)).data.map((p) => p.relationships.territory.data.id));
  const points = (await call('GET', `/v1/subscriptions/${id}/pricePoints?filter[territory]=${BASE}&limit=8000`)).data;
  const point = points.find((p) => Number(p.attributes.customerPrice) === Number(plan.price));
  if (!point) stop(`Apple doesn’t list a price of $${plan.price} for ${plan.name}.`);
  const same = (await call('GET', `/v1/subscriptionPricePoints/${point.id}/equalizations?include=territory&limit=8000`)).data;
  const pointFor = new Map([...same.map((p) => [p.relationships.territory.data.id, p.id]), [BASE, point.id]]);
  const missing = [...pointFor].filter(([territory]) => !priced.has(territory));
  for (let i = 0; i < missing.length; i += AT_ONCE) {
    await Promise.all(missing.slice(i, i + AT_ONCE).map(([territory, pricePoint]) => call('POST', '/v1/subscriptionPrices', { data: {
      type: 'subscriptionPrices', relationships: { ...sub, territory: link('territories', territory), subscriptionPricePoint: link('subscriptionPricePoints', pricePoint) },
    } })));
  }
  console.log(`✓ ${plan.name}, $${plan.price} a month${before ? ' (it was already there)' : ''}`);
}

await call('PATCH', `/v1/apps/${app.id}`, { data: { type: 'apps', id: app.id, attributes: {
  subscriptionStatusUrl: NOTICES, subscriptionStatusUrlVersion: 'V2', subscriptionStatusUrlForSandbox: NOTICES, subscriptionStatusUrlVersionForSandbox: 'V2',
} } });
console.log('✓ Notices about refunds and renewals go to Libertino’s server');

const todo = await prepareListing({ call, find: (path) => call('GET', path, undefined, true), app, ask, folder: new URL('../store/', import.meta.url), packs: packIds, plans: planIds })
  .catch((error) => stop(error.message));
const page = `https://appstoreconnect.apple.com/apps/${app.id}`;
console.log(`
Nearly there. Apple keeps these last steps for a person:
${[
    ...todo,
    'Under Business, check that the Paid Apps agreement says Active, and answer the question about being a trader in the EU.',
    `Fill in App Privacy, with the answers in docs/ios-release.md: ${page}/distribution/privacy`,
    'Look over the age rating and the content rights answer on the App Information page, since you’re the one confirming them.',
    `Open version 1.0.0, add the four packs and both plans under In-App Purchases and Subscriptions, and press Add for Review: ${page}/distribution`,
  ].map((step, n) => `${n + 1}. ${step}`).join('\n')}`);
