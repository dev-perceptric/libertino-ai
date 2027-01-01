import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Marked, type Tokens } from 'marked';
import { SITE_URL } from './addresses';
import { livePosts } from './blog';
import { CONTENT, esc, headFor, headingId, json, page, plain, PUBLISHER } from './sitePage';

// Guide pages: things we made, jobs people do with them, tools, model tests and new models. Each is a file in
// content/guides/<section>/<slug>.md that goes live at its `published:` time, like a blog post. Its pictures and videos
// are in public/guides/<slug>/. docs/writing.md says how to write one.

export const SECTIONS = {
  examples: { name: 'Examples', title: 'AI Pictures and Videos You Can Make Too', about: 'See what we made, copy the prompts and check what each one costs before you try it yourself.' },
  for: { name: 'By job', title: 'Ways to Use Libertino at Work', about: 'Find the kind of work you do, and follow the steps from first picture to finished post.' },
  tools: { name: 'Tools', title: 'What Libertino Can Do', about: 'One page for each tool, with its price, its limits and something we made.' },
  'how-to': { name: 'How-to guides', title: 'How to Make Things With Libertino', about: 'Short guides for one job at a time, with words you can copy and the reason behind each step.' },
  tests: { name: 'Model tests', title: 'AI Models, Tested Side by Side', about: 'The same prompt on several models, with every result shown.' },
  models: { name: 'New models', title: 'New AI Models, Tried and Priced', about: 'What each new model is good at, with our own sample and its price.' },
} as const;
export type Section = keyof typeof SECTIONS;
const MAKES = { picture: 'Pictures', video: 'Videos', sound: 'Sound' } as const;
type Makes = keyof typeof MAKES;

export type CostLine = { part: string; model: string; tries: number; credits: number };
export type Guide = {
  section: Section; slug: string; title: string; description: string; published: string | null; time: number; checked: string;
  makes: Makes; before: string | null; result: string | null; alt: string; body: string; costs: CostLine[]; credits: number; uses: string[];
  questions: [question: string, answer: string][];
};

const list = (words = ''): string[] => words.split(',').map((s) => s.trim()).filter(Boolean);
export const pathOf = (guide: Pick<Guide, 'section' | 'slug'>): string => `/${guide.section}/${guide.slug}`;
const isSection = (name: string): name is Section => Object.hasOwn(SECTIONS, name);

const readCosts = (table: string, where: string): CostLine[] => table.split('\n').filter((row) => row.startsWith('|')).slice(2).map((row) => {
  const [part = '', model = '', tries = '', credits = ''] = row.split('|').slice(1, -1).map((cell) => cell.trim());
  if (!/^\d+$/.test(tries) || !/^\d+$/.test(credits)) throw new Error(`${where}: the cost line "${part}" needs whole numbers for tries and credits`);
  return { part, model, tries: Number(tries), credits: Number(credits) };
});

export const parseGuide = (section: Section, slug: string, source: string): Guide => {
  const where = `${section}/${slug}`;
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!parts) throw new Error(`${where}: the lines between --- at the top are missing`);
  const about = Object.fromEntries(parts[1]!.split('\n').map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));
  const need = (key: string): string => { if (!about[key]) throw new Error(`${where}: "${key}:" is missing`); return about[key]; };
  const makes = need('makes') as Makes;
  if (!Object.hasOwn(MAKES, makes)) throw new Error(`${where}: unknown "makes: ${makes}"`);
  const time = about.published ? Date.parse(about.published) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(time)) throw new Error(`${where}: can't read the time in "published: ${about.published}"`);
  const [main = '', faq = ''] = parts[2]!.split(/^## FAQ$/m), [body = '', table = ''] = main.split(/^## Cost$/m);
  const costs = readCosts(table, where), uses = list(about.uses), result = about.result ?? null;
  if (!result && (section !== 'for' || uses.length === 0)) throw new Error(`${where}: it needs a "result:" to show${section === 'for' ? ' or pages in "uses:"' : ''}`);
  return {
    section, slug, title: need('title'), description: need('desc'), published: about.published ?? null, time, checked: need('checked'), makes,
    before: about.before ?? null, result, alt: result ? need('alt') : '', body: body.trim(), costs, credits: costs.reduce((sum, line) => sum + line.credits, 0), uses,
    questions: [...faq.matchAll(/^### (.+)\n([\s\S]*?)(?=^### |(?![\s\S]))/gm)].map((m) => [m[1]!.trim(), m[2]!.trim()]),
  };
};

let guides: Guide[] | null = null;
export const allGuides = (): Guide[] => (guides ??= (Object.keys(SECTIONS) as Section[]).flatMap((section) => {
  const folder = path.join(CONTENT, 'guides', section);
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => parseGuide(section, name.slice(0, -3), readFileSync(path.join(folder, name), 'utf8'))) : [];
}).sort((a, b) => b.time - a.time));
export const liveGuides = (now: number): Guide[] => allGuides().filter((guide) => guide.time <= now);
export const sectionsWith = (live: Guide[]): Section[] => (Object.keys(SECTIONS) as Section[]).filter((section) => live.some((guide) => guide.section === section));

// Pictures are WebP and every video has a poster beside it, so the page can keep room for both before they load.
const mediaFile = (address: string): string => path.join(process.cwd(), 'public', address);
export const sizeOf = (address: string): { width: number; height: number } => {
  const head = readFileSync(mediaFile(address)).subarray(0, 30);
  if (head.toString('latin1', 12, 16) !== 'VP8 ') throw new Error(`${address} isn't a plain WebP picture. Make it with scripts/guide-media.mjs`);
  return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
};
export const posterOf = (address: string): string => address.replace(/\.mp4$/, '-poster.webp');
const inFolder = (guide: Pick<Guide, 'slug'>, name: string): string => (name.startsWith('/') ? name : `/guides/${guide.slug}/${name}`);
const stillOf = (guide: Guide): string | null => (guide.result && /\.(webp|mp4)$/.test(guide.result) ? posterOf(inFolder(guide, guide.result)) : null);

/** The picture that stands for a guide, with its size. Null for one that is only a sound. */
export const shotOf = (guide: Guide): { src: string; width: number; height: number } | null => {
  const src = stillOf(guide);
  return src ? { src, ...sizeOf(src) } : null;
};

const media = (address: string, alt: string, first = false): string => {
  if (address.endsWith('.mp3')) return `<audio controls preload="none" src="${address}" aria-label="${esc(alt)}"></audio>`;
  const { width, height } = sizeOf(posterOf(address));
  return address.endsWith('.mp4')
    ? `<video controls playsinline preload="none" poster="${posterOf(address)}" width="${width}" height="${height}" aria-label="${esc(alt)}"><source src="${address}" type="video/mp4"></video>`
    : `<img src="${address}" alt="${esc(alt)}" width="${width}" height="${height}"${first ? ' fetchpriority="high"' : ' loading="lazy"'}>`;
};

const writer = (guide: Pick<Guide, 'slug'>, isLive: (address: string) => boolean) => {
  const markdown = new Marked({ gfm: true });
  markdown.use({
    renderer: {
      heading({ tokens, depth, text }: Tokens.Heading) { return `<h${depth} id="${headingId(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`; },
      link({ href, tokens }: Tokens.Link) {
        const words = this.parser.parseInline(tokens), [, first = ''] = href.split('/');
        if (href.startsWith('/') && (first === 'blog' || isSection(first))) return isLive(href.replace(/#.*|\/$/g, '')) ? `<a href="${esc(href)}">${words}</a>` : words;
        return `<a href="${esc(href)}"${href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${words}</a>`;
      },
      paragraph({ tokens }: Tokens.Paragraph) {
        const [only] = tokens, inner = this.parser.parseInline(tokens);
        return tokens.length === 1 && only!.type === 'image' ? inner : `<p>${inner}</p>\n`;
      },
      image({ href, text }: Tokens.Image) { return `<figure class="shot">${media(inFolder(guide, href), text)}<figcaption>${esc(text)}</figcaption></figure>\n`; },
      // ```prompt gets a button that copies the words exactly as written.
      code({ text, lang }: Tokens.Code) {
        return lang === 'prompt' ? `<div class="prompt"><pre>${esc(text)}</pre><button type="button" class="btn" data-copy>Copy prompt</button></div>\n` : `<pre><code>${esc(text)}</code></pre>\n`;
      },
      // Guides are written in Markdown only.
      html({ text }: Tokens.HTML | Tokens.Tag) { return esc(text); },
    },
  });
  return (text: string): string => (markdown.parse(text) as string).replace(/<table>/g, '<div class="wide" tabindex="0"><table>').replace(/<\/table>/g, '</table></div>');
};

/** Turns a page's Markdown into HTML, the way guides are written. */
export const guideWriter = (slug: string, isLive: (address: string) => boolean): ((text: string) => string) => writer({ slug }, isLive);

const dollars = (credits: number): string => `$${(credits / 100).toFixed(2)}`;
const costTable = (guide: Guide): string => {
  if (guide.costs.length === 0) return '';
  const row = (cells: (string | number)[]) => `<tr>${cells.map((cell) => `<td>${typeof cell === 'number' ? cell : esc(cell)}</td>`).join('')}</tr>`;
  return `<h2 id="cost">What does it cost in Libertino?</h2>
<p>This comes to <strong>${guide.credits} credits (${dollars(guide.credits)})</strong> at the prices we checked on ${longDay(guide.checked)}. One credit is one US cent. Prices can change, so you always see the current one before you agree.</p>
<div class="wide" tabindex="0"><table><thead><tr><th>Part</th><th>Model</th><th>Tries</th><th>Credits</th></tr></thead><tbody>${guide.costs.map((line) => row([line.part, line.model, line.tries, line.credits])).join('')}<tr><td><strong>Total</strong></td><td></td><td></td><td><strong>${guide.credits}</strong></td></tr></tbody></table></div>`;
};

const longDay = (date: string): string => new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
// A page with only a sound has no picture, so its card gets a sound wave drawn from its name.
const WAVE_BARS = 15;
const waveOf = (guide: Guide): string => {
  const bars = Array.from({ length: WAVE_BARS }, (_, i) => {
    const height = 16 + ((guide.slug.charCodeAt(i % guide.slug.length) * (i + 7)) % 72);
    return `<rect x="${i * 8 + 42}" y="${125 - height / 2}" width="4" height="${height}" rx="2"/>`;
  });
  return `<svg class="wave" viewBox="0 0 200 250" aria-hidden="true">${bars.join('')}</svg>`;
};
const faceOf = (guide: Guide): string => {
  const still = stillOf(guide);
  if (still) return `<img src="${still}" alt="" width="${sizeOf(still).width}" height="${sizeOf(still).height}" loading="lazy">`;
  return guide.makes === 'sound' ? waveOf(guide) : '';
};
const card = (guide: Guide): string => {
  return `<a href="${pathOf(guide)}">${faceOf(guide)}<div><h3>${esc(guide.title)}</h3>${guide.credits > 0 ? `<small>${guide.credits} credits</small>` : ''}</div></a>`;
};
const cards = (title: string, shown: Guide[]): string => (shown.length > 0 ? `<h2 id="${headingId(title)}">${title}</h2><div class="cards">${shown.map(card).join('')}</div>` : '');

const trail = (steps: [name: string, address: string][]): string =>
  json({ '@type': 'BreadcrumbList', itemListElement: steps.map(([name, to], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE_URL}${to}` })) });

const resultData = (guide: Guide, still: string | null): string => {
  if (!guide.result) return '';
  const contentUrl = SITE_URL + inFolder(guide, guide.result), about = { name: guide.title, description: guide.alt, contentUrl, creator: PUBLISHER };
  if (guide.result.endsWith('.mp4')) return json({ '@type': 'VideoObject', ...about, thumbnailUrl: SITE_URL + still, uploadDate: guide.published });
  return json({ '@type': guide.result.endsWith('.mp3') ? 'AudioObject' : 'ImageObject', ...about });
};

export const renderGuide = (guide: Guide, live: Guide[], posts: Set<string> = new Set()): string => {
  const known = new Map(live.map((other) => [pathOf(other), other]));
  const write = writer(guide, (address) => known.has(address) || posts.has(address) || (isSection(address.slice(1)) && live.some((other) => other.section === address.slice(1))));
  const { name } = SECTIONS[guide.section], address = pathOf(guide), still = stillOf(guide), result = guide.result ? inFolder(guide, guide.result) : null;
  const made = guide.uses.flatMap((other) => known.get(other) ?? []);
  const usedBy = live.filter((other) => other.uses.includes(address));
  // The three that went live just before this one, going round to the newest, so every page gets links.
  const family = live.filter((other) => other.section === guide.section), at = family.findIndex((other) => other.slug === guide.slug);
  const more = [...family.slice(at + 1), ...family.slice(0, Math.max(at, 0))].slice(0, 3);
  const before = guide.before ? `<figure class="shot start">${media(inFolder(guide, guide.before), 'The photo we started with')}<figcaption>The photo we started with</figcaption></figure>` : '';
  const faq = guide.questions.map(([question, answer]) => `<details><summary>${esc(question)}</summary>${write(answer)}</details>`).join('');
  return page(
    headFor(`${guide.title} | Libertino`, guide.description, address, still, [
      resultData(guide, still),
      trail([['Home', '/'], [name, `/${guide.section}`], [guide.title, address]]),
      guide.questions.length > 0 ? json({ '@type': 'FAQPage', mainEntity: guide.questions.map(([question, text]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: plain(text) } })) }) : '',
    ].join('')),
    `<div class="guide-top${result ? '' : ' alone'}"><div><nav aria-label="Where you are"><a href="/">Home</a><span>/</span><a href="/${guide.section}">${name}</a></nav><h1>${esc(guide.title)}</h1><p>${esc(guide.description)}</p>${guide.credits > 0 ? `<p class="guide-price"><b>${guide.credits} credits</b> (${dollars(guide.credits)}) to make in Libertino</p>` : ''}<div class="go"><a href="/studio" class="btn">Make your own</a></div></div>${result ? `<figure>${media(result, guide.alt, true)}</figure>` : ''}</div>
<article class="article guide">${before}${write(guide.body)}${cards('See how we made these', made)}${costTable(guide)}${cards('Use it for', usedBy.slice(0, 6))}${faq ? `<h2 id="faq">Common questions</h2><div class="faq">${faq}</div>` : ''}${cards('More to try', more)}</article>`,
  );
};

const renderList = (section: Section, live: Guide[]): string => {
  const { name, title, about } = SECTIONS[section], shown = live.filter((guide) => guide.section === section);
  const kinds = (Object.keys(MAKES) as Makes[]).filter((kind) => shown.some((guide) => guide.makes === kind));
  const sorts = [['all', 'All'], ...kinds.map((kind) => [kind, MAKES[kind]])].map(([kind, words]) => `<button type="button" data-kind="${kind}" aria-pressed="${kind === 'all'}">${words}</button>`).join('');
  return page(
    headFor(`${title} | Libertino`, about, `/${section}`, null, trail([['Home', '/'], [name, `/${section}`]])),
    `<div class="blog-top"><h1>${title}</h1><p>${about}</p></div>
<div class="sorts" role="group" aria-label="Kind of result">${sorts}<label><span class="sr">Search these pages</span><input type="search" placeholder="Search these pages" autocomplete="off"></label></div>
<ul class="posts guides">${shown.map((guide) => {
  return `<li data-kind="${guide.makes}"><a href="${pathOf(guide)}">${faceOf(guide)}<div><h2>${esc(guide.title)}</h2><p>${esc(guide.description)}</p>${guide.credits > 0 ? `<small>${guide.credits} credits</small>` : ''}</div></a></li>`;
}).join('')}</ul>
<p class="no-posts" hidden>We couldn’t find a page for that. Try a shorter word, such as “coffee”.</p>`,
  );
};

// A page only changes when something else goes live, so each is made once until then.
let ready: { count: string; pages: Map<string, string> } = { count: '', pages: new Map() };

/** A guide's page, or a section's list for null. Undefined when there's nothing to show yet. */
export const guidePage = (section: Section, slug: string | null, now: number): string | undefined => {
  const live = liveGuides(now), posts = livePosts(now), count = `${live.length} ${posts.length}`;
  if (ready.count !== count) ready = { count, pages: new Map() };
  const key = `${section}/${slug ?? ''}`, done = ready.pages.get(key);
  if (done) return done;
  const guide = live.find((other) => other.section === section && other.slug === slug);
  if (slug === null ? !sectionsWith(live).includes(section) : !guide) return undefined;
  const html = guide ? renderGuide(guide, live, new Set(posts.map((post) => `/blog/${post.slug}`))) : renderList(section, live);
  ready.pages.set(key, html);
  return html;
};
