// Takes the pictures of tool homepages shown in blog posts. Run from apps/web:
//   node scripts/blog-screenshots.mjs            every tool that has no picture yet
//   node scripts/blog-screenshots.mjs kling-ai   only these, taken again
// Look at every new picture before you commit it: a site can answer with a robot check or a cookie wall.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? '@playwright/test');
const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const tools = JSON.parse(readFileSync(here('../content/blog-tools.json'), 'utf8'));
const FOLDER = here('../public/blog/tools/');
const VIEW = { width: 1280, height: 800 }, SAVED = { width: 1200, height: 750 };
const AT_ONCE = 8, SETTLE = 7000;
const REFUSE = /^(reject|decline|refuse|deny)( all)?( cookies)?$|^(only |use )?(necessary|essential)( cookies)?( only)?$|^continue without accepting$|^(do not|don.t) allow( all)?( cookies)?$|^no,? thanks$/i;
const CLOSE = /^(accept|allow|agree)( all)?( cookies)?$|^(ok, )?(got it|ok|okay|i agree|close|dismiss)!?$/i;

mkdirSync(FOLDER, { recursive: true });
const asked = process.argv.slice(2);
const queue = (asked.length > 0 ? asked : Object.keys(tools).filter((slug) => !existsSync(`${FOLDER}${slug}.webp`)));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'America/New_York', reducedMotion: 'reduce' });
const shrink = await context.newPage();
let failed = 0;

const answerCookies = async (page) => {
  for (const words of [REFUSE, CLOSE]) {
    const button = page.getByRole('button', { name: words }).or(page.getByRole('link', { name: words })).first();
    if (await button.isVisible().catch(() => false)) { await button.click({ timeout: 3000 }).catch(() => {}); break; }
  }
};

const shoot = async (slug) => {
  const page = await context.newPage(), missing = [];
  // Some opening animations never end when motion is reduced.
  if (tools[slug].motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
  page.on('requestfailed', (request) => { if (['stylesheet', 'font', 'image'].includes(request.resourceType())) missing.push(new URL(request.url()).hostname); });
  try {
    const answer = await page.goto(tools[slug].url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    if (!answer?.ok()) throw new Error(`answered ${answer?.status()}`);
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {});
    await answerCookies(page);
    // Offers open a few seconds in, and opening animations need time to finish.
    await page.waitForTimeout(SETTLE);
    await answerCookies(page);
    await page.keyboard.press('Escape');
    const close = page.locator('[role=dialog] button[aria-label*=close i], [aria-label="Close" i], [aria-label*="close popup" i], [aria-label*="close modal" i], [aria-label*="close dialog" i]');
    for (const button of await close.all()) if (await button.isVisible().catch(() => false)) await button.click({ timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(1500);
    const png = (await page.screenshot({ timeout: 30_000 })).toString('base64');
    const webp = await shrink.evaluate(async ([data, { width, height }]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width, height }), pen = canvas.getContext('2d');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, 0, 0, width, height);
      return canvas.toDataURL('image/webp', 0.82).split(',')[1];
    }, [png, SAVED]);
    writeFileSync(`${FOLDER}${slug}.webp`, Buffer.from(webp, 'base64'));
    console.log(`ok      ${slug}  "${await page.title()}"  ${page.url()}${missing.length > 0 ? `\n        LOOK: styles, fonts or pictures didn't load from ${[...new Set(missing)].join(', ')}` : ''}`);
  } catch (error) {
    failed += 1;
    console.log(`failed  ${slug}  ${tools[slug].url}  ${String(error.message).split('\n')[0]}`);
  } finally {
    await page.close();
  }
};

await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let slug = queue.shift(); slug; slug = queue.shift()) await shoot(slug); }));
await browser.close();
console.log(failed > 0 ? `${failed} failed` : 'all done');
