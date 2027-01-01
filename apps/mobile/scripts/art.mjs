// Copies Libertino's own art into the app: pixel sprites, scenes, maker logos, and ideas with their real results from the
// guides. Run it again after changing any of them: node scripts/art.mjs (needs ffmpeg and the web app's Chromium).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { NAMES, shapesOf } from '../../web/homepage/pixels.mjs';

const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const here = (path) => new URL(`../${path}`, import.meta.url).pathname;
const web = (path) => new URL(`../../web/${path}`, import.meta.url).pathname;
const save = (path, data) => writeFileSync(here(path), `${JSON.stringify(data, null, 1)}\n`);

const IDEAS = {
  image: ['food-truck-tacos', 'moon-colony', 'paper-cut-town', 'croissant-torn-open', 'haunted-library', 'glass-letters', 'iced-latte-layers', 'kitten-adventure', 'concert-poster', 'view-from-a-train', 'fruit-falling-into-water', 'embroidered-landmark'],
  video: ['paper-city', 'train-mystery', 'hand-drawn-loop', 'candle-at-night', 'watch-with-a-light-sweep', 'gadget-that-comes-apart'],
  voice: ['calm-narrator', 'whispered-story'],
  song: ['acid-jazz', 'birthday-song', 'lullaby', 'synthwave', 'indie-pop', '1950s-ballad', 'cafe-piano-music', 'podcast-intro', 'trailer-music'],
};
const SCENES = ['photo', 'video', 'voice', 'song', 'advert', 'film', 'beach', 'city', 'forest', 'cake', 'whale', 'rocket', 'cup', 'evening', 'guitar'];
const SCENE_SIZE = { width: 176, height: 150 };
const IDEA_WIDTH = 480;

save('src/data/pixels.json', Object.fromEntries(NAMES.map((name) => [name, shapesOf(name)])));
save('src/data/logos.json', Object.fromEntries(readdirSync(web('public/logos')).filter((f) => f.endsWith('.svg')).map((f) => [f.slice(0, -4), readFileSync(web(`public/logos/${f}`), 'utf8').trim()])));

const ideas = Object.entries(IDEAS).flatMap(([kind, names]) => names.map((id) => {
  const page = (() => { try { return readFileSync(web(`content/guides/examples/${id}.md`), 'utf8'); } catch { return null; } })();
  if (!page) return null;
  const [, head] = page.split('---');
  const field = (name) => new RegExp(`^${name}: (.*)$`, 'm').exec(head)?.[1];
  const prompt = /```prompt\n([\s\S]*?)```/.exec(page)?.[1].trim();
  if (kind === 'image' || kind === 'video') {
    const from = kind === 'video' ? field('result').replace('.mp4', '-poster.webp') : field('result');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', web(`public${from}`), '-vf', `scale=${IDEA_WIDTH}:-2`, '-q:v', '78', here(`assets/ideas/${id}.webp`)]);
  }
  return { id, kind, title: field('title'), prompt };
})).filter(Boolean);
save('src/data/ideas.json', ideas);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage();
await page.setContent('<body></body>');
await page.addScriptTag({ content: `const SPRITES = ${JSON.stringify(Object.fromEntries(NAMES.map((n) => [n, shapesOf(n)])))};\n${readFileSync(web('homepage/scenes.js'), 'utf8')}\nwindow.drawScene = (name, size) => { const c = Object.assign(document.createElement('canvas'), size); c.dataset.scene = name; scene(c, true); return c.toDataURL('image/png'); };` });
for (const name of SCENES) {
  const url = await page.evaluate(([n, size]) => {
    // Still pictures arrive sharp after the last of their steps.
    const c = Object.assign(document.createElement('canvas'), size); c.dataset.scene = n; window.scene(c, true); return window.drawScene(n, size);
  }, [name, SCENE_SIZE]);
  writeFileSync(here(`assets/scenes/${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
}
await browser.close();

const need = (names, folder, ext) => names.map((n) => `  '${n}': require('../../assets/${folder}/${n}.${ext}'),`).join('\n');
writeFileSync(here('src/data/art.ts'), `// Made by scripts/art.mjs.\nexport const SCENES: Record<string, number> = {\n${need(SCENES, 'scenes', 'png')}\n};\nexport const IDEA_PICTURES: Record<string, number> = {\n${need(ideas.filter((i) => i.kind === 'image' || i.kind === 'video').map((i) => i.id), 'ideas', 'webp')}\n};\n`);
