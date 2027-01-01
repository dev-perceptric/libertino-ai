// Fills in everything App Review looks at for version 1.0.0: the words, pictures, age rating, price, countries, build and
// contact. app-store-setup.mjs runs it after the packs and plans. Running it again updates the words and keeps the pictures.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const VERSION = '1.0.0';
// Build 6 is the first that asks before sending anything to outside AI, which Apple requires.
const FIRST_BUILD = 6;
const LOCALE = 'en-US';
const BASE = 'USA';
// Apple asks for a government license to offer an AI app in mainland China.
const LEFT_OUT = ['CHN'];
const SITE = 'https://libertino.chat';
const CAN_EDIT = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
// The 6.9-inch iPhone. Apple scales these for every smaller one.
const DISPLAY = 'APP_IPHONE_67';
const PICTURES = ['1-ask.jpg', '2-models.jpg', '3-picture.jpg', '4-video.jpg', '5-social.jpg'];
const PACK_PICTURE = 'review-credits.jpg';
const PLAN_PICTURE = 'review-plans.jpg';
const PICTURE_WAIT_MS = 3000;
const PICTURE_LOOKS = 40;

const LISTING = {
  name: 'Libertino: AI Photo & Video',
  subtitle: 'Make images, voices and songs',
  privacyPolicyUrl: `${SITE}/privacy`,
};
const WORDS = {
  keywords: 'ai art,image generator,video maker,text to speech,ai voice,song maker,music,text to video,animate',
  supportUrl: `${SITE}/support`,
  marketingUrl: SITE,
  promotionalText: 'Describe an idea, pick a model, and see the price before you make it.',
  description: `Libertino helps you turn an idea into a picture, a video, a voice or a song, all in one chat. Describe what you'd like, pick a model, and you'll see the price before you make anything.

If you're not sure where to begin, try one of the ready-made ideas above the chat box. A tap fills in the words, so you can change a few and see what happens.

What you can make
• Pictures from a description, or from a photo of your own
• Short videos, including ones that bring a picture to life
• Voices that read your text aloud
• Songs in the style you describe

Choose the model that fits
A model is the AI that does the making, and each one has its own strengths. You can choose from well-known makers in one place, and the app suggests a good one to start with.

Pay for what you use
Libertino runs on credits. You buy a pack once, and your credits don't expire. If something fails, its credits go back to your balance.

Post to your own pages
If you'd like to post from the app too, you can add a plan. Creator connects 5 social accounts and Agency connects 30. Plans renew every month until you cancel, which you can do in your iPhone's settings up to a day before the next payment. Everything else in the app works without one.

Your work
Finished files stay in your gallery for 30 days, so it's a good idea to save your favorites to your phone.

Questions, or stuck on something? Write to support@libertino.chat and we'll be glad to help.

Terms: ${SITE}/terms
Privacy: ${SITE}/privacy`,
};

// People can ask for fiction with dark themes, so those are "infrequent". Sexual content and gore are never allowed.
const AGE = {
  alcoholTobaccoOrDrugUseOrReferences: 'INFREQUENT', gunsOrOtherWeapons: 'INFREQUENT', horrorOrFearThemes: 'INFREQUENT', matureOrSuggestiveThemes: 'INFREQUENT',
  profanityOrCrudeHumor: 'INFREQUENT', violenceCartoonOrFantasy: 'INFREQUENT', violenceRealistic: 'INFREQUENT',
  contests: 'NONE', gamblingSimulated: 'NONE', medicalOrTreatmentInformation: 'NONE', sexualContentGraphicAndNudity: 'NONE', sexualContentOrNudity: 'NONE', violenceRealisticProlongedGraphicOrSadistic: 'NONE',
  advertising: false, ageAssurance: false, gambling: false, healthOrWellnessTopics: false, lootBox: false, messagingAndChat: false, parentalControls: false, socialMedia: false,
  unrestrictedWebAccess: false, userGeneratedContent: false,
  // The app is for adults.
  ageRatingOverrideV2: 'EIGHTEEN_PLUS',
};

const NOTES = `Libertino makes pictures, videos, voices and songs with AI models. Everything starts from the chat box on the first screen.

LOGGING IN: no test account is needed. Please use "Sign in with Apple" with any Apple Account. A new account starts with no credits.

CREDITS: tap "Log in" or the number at the top right, or open Credits in the menu, and buy a pack. Sandbox purchases add real credits, up to 1,000 for each account. Then type a request and press send. A picture takes a few seconds, and a video can take a few minutes.

PLANS: open the menu at the top left, then Social. Creator and Agency are monthly subscriptions that let a person connect their own social accounts and post to them. "Restore my plan", the terms and the privacy page are on the same screen.

AI AND PRIVACY: before the first request, the app names the companies that get the person's words and pictures and asks for permission. "Not now" sends nothing.

SAFETY: every request, upload and finished file is checked automatically, and sexual content is never allowed. The rules are at ${SITE}/rules. Each creation has a "Report a problem with this" link.

DELETING AN ACCOUNT: menu, Account and help, Delete my account.`;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const link = (type, id) => ({ data: { type, id } });

// `call` talks to Apple and stops with its words when it says no. `find` is the same, and answers null for something that isn't there yet.
export async function prepareListing({ call, find, app, ask, folder, packs, plans }) {
  const todo = [];
  const change = (type, id, attributes, relationships) => call('PATCH', `/v1/${type}/${id}`, { data: { type, id, ...(attributes ? { attributes } : {}), ...(relationships ? { relationships } : {}) } });
  const create = async (type, attributes, relationships, version = 'v1') => (await call('POST', `/${version}/${type}`, { data: { type, ...(attributes ? { attributes } : {}), relationships } })).data;

  const versions = (await call('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=50`)).data;
  let version = versions.find((v) => CAN_EDIT.includes(v.attributes.appVersionState));
  if (!version && versions.length > 0) {
    console.log(`• The listing is left as it is, because version ${versions[0].attributes.versionString} is ${versions[0].attributes.appVersionState.toLowerCase().replaceAll('_', ' ')}.`);
    return todo;
  }
  const about = { versionString: VERSION, copyright: `${new Date().getFullYear()} Perceptric LLC`, releaseType: 'AFTER_APPROVAL' };
  if (version) await change('appStoreVersions', version.id, about);
  else version = await create('appStoreVersions', { ...about, platform: 'IOS' }, { app: link('apps', app.id) });

  const texts = (await call('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`)).data;
  let text = texts.find((t) => t.attributes.locale === LOCALE);
  if (text) await change('appStoreVersionLocalizations', text.id, WORDS);
  else text = await create('appStoreVersionLocalizations', { ...WORDS, locale: LOCALE }, { appStoreVersion: link('appStoreVersions', version.id) });

  const infos = (await call('GET', `/v1/apps/${app.id}/appInfos?limit=50`)).data;
  const info = infos.find((i) => CAN_EDIT.includes(i.attributes.state)) ?? infos[0];
  const names = (await call('GET', `/v1/appInfos/${info.id}/appInfoLocalizations?limit=50`)).data;
  const name = names.find((n) => n.attributes.locale === LOCALE);
  if (name) await change('appInfoLocalizations', name.id, LISTING);
  else await create('appInfoLocalizations', { ...LISTING, locale: LOCALE }, { appInfo: link('appInfos', info.id) });
  await change('appInfos', info.id, null, { primaryCategory: link('appCategories', 'PHOTO_AND_VIDEO'), secondaryCategory: link('appCategories', 'GRAPHICS_AND_DESIGN') });
  await change('apps', app.id, { contentRightsDeclaration: 'DOES_NOT_USE_THIRD_PARTY_CONTENT' });
  console.log('✓ Name, description, keywords and categories');

  const age = (await call('GET', `/v1/appInfos/${info.id}/ageRatingDeclaration`)).data;
  await change('ageRatingDeclarations', age.id, AGE);
  console.log('✓ Age rating, 18+');

  const prices = await find(`/v1/apps/${app.id}/appPriceSchedule`);
  if (!prices?.data) {
    const points = (await call('GET', `/v1/apps/${app.id}/appPricePoints?filter[territory]=${BASE}&limit=200`)).data;
    const free = points.find((p) => Number(p.attributes.customerPrice) === 0);
    const price = '${free}';
    await call('POST', '/v1/appPriceSchedules', {
      data: { type: 'appPriceSchedules', relationships: { app: link('apps', app.id), baseTerritory: link('territories', BASE), manualPrices: { data: [{ type: 'appPrices', id: price }] } } },
      included: [{ type: 'appPrices', id: price, attributes: { startDate: null }, relationships: { appPricePoint: link('appPricePoints', free.id) } }],
    });
  }
  const places = await find(`/v1/apps/${app.id}/appAvailabilityV2`);
  if (!places?.data) {
    const territories = (await call('GET', '/v1/territories?limit=200')).data.map(({ id }) => id);
    await call('POST', '/v2/appAvailabilities', {
      data: { type: 'appAvailabilities', attributes: { availableInNewTerritories: true }, relationships: { app: link('apps', app.id), territoryAvailabilities: { data: territories.map((id) => ({ type: 'territoryAvailabilities', id: `\${${id}}` })) } } },
      included: territories.map((id) => ({ type: 'territoryAvailabilities', id: `\${${id}}`, attributes: { available: !LEFT_OUT.includes(id) }, relationships: { territory: link('territories', id) } })),
    });
    console.log('✓ Free to download, everywhere except mainland China');
  } else console.log('✓ Price and countries (the countries were already chosen)');

  const builds = (await call('GET', `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${VERSION}&filter[expired]=false&filter[processingState]=VALID&sort=-uploadedDate&limit=1`)).data;
  if (Number(builds[0]?.attributes.version) >= FIRST_BUILD) {
    await change('appStoreVersions', version.id, null, { build: link('builds', builds[0].id) });
    console.log(`✓ Build ${builds[0].attributes.version}`);
  } else todo.push(`Run this again once build ${FIRST_BUILD} or newer shows up in TestFlight, so it can be added to the version.`);

  const contact = await find(`/v1/appStoreVersions/${version.id}/appStoreReviewDetail`);
  const review = { demoAccountRequired: false, notes: NOTES };
  if (!contact?.data?.attributes?.contactPhone) {
    console.log('\nApple needs someone to reach during the review. These answers only go to Apple.');
    Object.assign(review, { contactFirstName: await ask('First name: '), contactLastName: await ask('Last name: '), contactEmail: await ask('Email: '), contactPhone: await ask('Phone, with country code, like +1 555 010 0000: ') });
  }
  if (contact?.data) await change('appStoreReviewDetails', contact.data.id, review);
  else await create('appStoreReviewDetails', review, { appStoreVersion: link('appStoreVersions', version.id) });
  console.log('✓ Contact and notes for App Review');

  // Apple hands out addresses for the parts of a picture, then checks that it arrived whole.
  const upload = async (type, file, relationships) => {
    const bytes = readFileSync(new URL(file, folder));
    const made = await create(type, { fileName: file, fileSize: bytes.length }, relationships);
    for (const part of made.attributes.uploadOperations) {
      const headers = Object.fromEntries(part.requestHeaders.map((h) => [h.name, h.value]));
      const res = await fetch(part.url, { method: part.method, headers, body: bytes.subarray(part.offset, part.offset + part.length) });
      if (!res.ok) throw new Error(`Apple didn’t take ${file} (${res.status}). Please run this again.`);
    }
    await change(type, made.id, { uploaded: true, sourceFileChecksum: createHash('md5').update(bytes).digest('hex') });
    for (let i = 0; i < PICTURE_LOOKS; i++) {
      const { state, errors } = (await call('GET', `/v1/${type}/${made.id}`)).data.attributes.assetDeliveryState ?? {};
      if (state === 'COMPLETE') return;
      if (state === 'FAILED') throw new Error(`Apple turned down ${file}: ${(errors ?? []).map((e) => e.description).join(', ')}`);
      await wait(PICTURE_WAIT_MS);
    }
  };
  const remove = (type, id) => call('DELETE', `/v1/${type}/${id}`);
  const isWhole = (picture) => picture?.attributes.assetDeliveryState?.state === 'COMPLETE';

  const sets = (await call('GET', `/v1/appStoreVersionLocalizations/${text.id}/appScreenshotSets?limit=50`)).data;
  const set = sets.find((s) => s.attributes.screenshotDisplayType === DISPLAY)
    ?? await create('appScreenshotSets', { screenshotDisplayType: DISPLAY }, { appStoreVersionLocalization: link('appStoreVersionLocalizations', text.id) });
  const shown = (await call('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`)).data;
  for (const old of shown.filter((p) => !isWhole(p))) await remove('appScreenshots', old.id);
  // One at a time, because they're shown in the order they arrive.
  for (const file of PICTURES) {
    if (!shown.some((p) => isWhole(p) && p.attributes.fileName === file)) await upload('appScreenshots', file, { appScreenshotSet: link('appScreenshotSets', set.id) });
  }
  const proof = async (type, path, file, relationships) => {
    const before = (await find(path))?.data;
    if (isWhole(before)) return;
    if (before) await remove(type, before.id);
    await upload(type, file, relationships);
  };
  for (const id of packs) await proof('inAppPurchaseAppStoreReviewScreenshots', `/v2/inAppPurchases/${id}/appStoreReviewScreenshot`, PACK_PICTURE, { inAppPurchaseV2: link('inAppPurchases', id) });
  for (const id of plans) await proof('subscriptionAppStoreReviewScreenshots', `/v1/subscriptions/${id}/appStoreReviewScreenshot`, PLAN_PICTURE, { subscription: link('subscriptions', id) });
  console.log(`✓ ${PICTURES.length} pictures for the store, and one for each pack and plan`);
  return todo;
}
