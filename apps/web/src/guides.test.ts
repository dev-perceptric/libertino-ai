import { existsSync, readdirSync, statSync } from 'node:fs';
import { expect, it } from 'vitest';
import nextConfig from '../next.config';
import { APP_URL, SITE_URL } from './lib/addresses';
import { allGuides, guidePage, liveGuides, parseGuide, pathOf, renderGuide, SECTIONS } from './lib/guides';
import { sitemap } from './lib/sitemap';

const guides = allGuides();
const inOrder = guides.filter((guide) => guide.published).sort((a, b) => a.time - b.time);
const first = inOrder[0]!, last = inOrder.at(-1)!;
// Too many new pages in one day looks like spam to a search engine.
const PAGES_PER_DAY = 13;
const KB = 1024, MB = KB * KB;

const TOP = ['title: A', 'desc: B', 'makes: picture', 'checked: 2026-12-30', 'published: 2026-12-30T09:00Z', 'alt: C', 'result: /guides/coffee-bag-morning-light/result.webp'];
const file = (body = 'Hi', top = TOP) => `---\n${top.join('\n')}\n---\n${body}`;

// The page keeps short words together with no-break spaces.
const spaced = (html: string) => html.replaceAll('\u00a0', ' ');

it('a guide appears at its time and not before', () => {
  const { section, slug } = first;
  expect(guidePage(section, slug, first.time - 1)).toBeUndefined();
  expect(guidePage(section, null, first.time - 1)).toBeUndefined();
  expect(sitemap(first.time - 1)).not.toContain(`/${section}`);

  expect(guidePage(section, slug, first.time)).toContain(`<link rel="canonical" href="${SITE_URL}${pathOf(first)}">`);
  expect(guidePage(section, null, first.time)).toContain(`href="${pathOf(first)}"`);
  expect(sitemap(first.time)).toContain(`<loc>${SITE_URL}${pathOf(first)}</loc>`);
  expect(guidePage(last.section, last.slug, first.time)).toBeUndefined();
  expect(parseGuide('examples', 'x', file('Hi', TOP.filter((line) => !line.startsWith('published')))).time).toBe(Number.POSITIVE_INFINITY);
});

it('an empty section has no page', () => {
  for (const section of Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]) {
    if (!guides.some((guide) => guide.section === section)) expect(guidePage(section, null, last.time), section).toBeUndefined();
  }
});

it('a link to a page that isn’t live is plain words', () => {
  const guide = parseGuide('examples', 'x', file('See [the burger](/examples/burger), [a post](/blog/later) and [all](/examples).'));
  const early = renderGuide(guide, [guide]);
  expect(early).not.toMatch(/href="\/(examples\/burger|blog\/later)"/);
  const burger = { ...guide, slug: 'burger' };
  expect(spaced(renderGuide(guide, [guide, burger], new Set(['/blog/later'])))).toMatch(/href="\/examples\/burger">the burger<\/a>.*href="\/blog\/later"/);
  expect(early).toContain('href="/examples">all</a>');
});

it('adds up the credits, and refuses a line that isn’t a number', () => {
  const costs = (credits: string) => file(`Hi\n\n## Cost\n\n| Part | Model | Tries | Credits |\n|---|---|---|---|\n| Photo | M | 1 | 2 |\n| Clip | M | 1 | ${credits} |\n`);
  const guide = parseGuide('examples', 'x', costs('18'));
  expect(guide.credits).toBe(20);
  expect(spaced(renderGuide(guide, [guide]))).toContain('20 credits ($0.20)');
  expect(() => parseGuide('examples', 'x', costs('about 18'))).toThrow('examples/x: the cost line "Clip"');
});

it('refuses a guide with something missing', () => {
  expect(() => parseGuide('examples', 'x', 'no top')).toThrow('missing');
  for (const key of ['title', 'desc', 'makes', 'checked', 'alt']) expect(() => parseGuide('examples', 'x', file('Hi', TOP.filter((line) => !line.startsWith(`${key}:`))))).toThrow(`examples/x: "${key}:"`);
  const noResult = TOP.filter((line) => !line.startsWith('result'));
  expect(() => parseGuide('examples', 'x', file('Hi', noResult))).toThrow('result');
  expect(() => parseGuide('for', 'x', file('Hi', noResult))).toThrow('uses');
});

it('a job shows its examples, and an example shows its jobs', () => {
  const example = parseGuide('examples', 'one', file());
  const job = parseGuide('for', 'cafes', file('Hi', [...TOP.filter((line) => !line.startsWith('result')), 'uses: /examples/one']));
  expect(renderGuide(job, [job, example])).toContain('href="/examples/one"');
  expect(renderGuide(example, [job, example])).toContain('href="/for/cafes"');
  expect(renderGuide(job, [job])).not.toContain('href="/examples/one"');
});

it('shows a prompt exactly as written', () => {
  const guide = parseGuide('examples', 'x', file('```prompt\nSay "hi" <now>\nand wait 5 seconds\n```'));
  expect(renderGuide(guide, [guide])).toContain('<pre>Say &quot;hi&quot; &lt;now&gt;\nand wait 5 seconds</pre>');
});

it('every guide is whole once all are live, and names only pages that exist', () => {
  const known = new Set(guides.map(pathOf));
  for (const guide of guides) {
    expect(guide.uses.filter((address) => !known.has(address)), guide.slug).toEqual([]);
    const html = guidePage(guide.section, guide.slug, last.time)!;
    expect(html, guide.slug).not.toMatch(/\{\{|undefined|NaN/);
    expect(html, guide.slug).toContain('"@type":"FAQPage"');
    if (guide.result) expect(html, guide.slug).toMatch(/"@type":"(Video|Image|Audio)Object"/);
    for (const video of html.match(/<video[^>]*>/g) ?? []) expect(video).toMatch(/controls playsinline preload="none" poster="[^"]+" width="\d+" height="\d+"/);
    for (const [, address] of html.matchAll(/(?:src|poster)="(\/guides\/[^"]+)"/g)) expect(existsSync(`public${address}`), address).toBe(true);
  }
  expect(liveGuides(last.time)).toHaveLength(inOrder.length);
});

it('every link inside a guide goes to a page that exists', () => {
  const known = new Set([...guides.map(pathOf), ...Object.keys(SECTIONS).map((section) => `/${section}`)]);
  for (const guide of guides) {
    for (const [, address] of guide.body.matchAll(/\]\((\/[^)#]+)/g)) if (!/^\/(blog|guides)\b/.test(address!)) expect(known, `${guide.slug} links to ${address}`).toContain(address);
  }
});

it('a guide never links to one that comes out later', () => {
  const out = new Map(guides.map((guide) => [pathOf(guide), guide.published!]));
  for (const guide of guides) {
    for (const [, address] of guide.body.matchAll(/\]\((\/[^)#]+)/g)) {
      const linked = out.get(address!);
      if (linked) expect(Date.parse(linked), `${guide.slug} links to ${address}`).toBeLessThanOrEqual(Date.parse(guide.published!));
    }
  }
});

it('every card has something to look at, and no page shows a file name', () => {
  for (const guide of guides) expect(guide.body, guide.slug).not.toMatch(/^B? ?[\w-]+\.webp$/m);
  expect(guidePage('examples', null, last.time)!.match(/<li data-kind="sound"><a [^>]*><(svg|img)/g)).toHaveLength(guides.filter((g) => g.section === 'examples' && g.makes === 'sound').length);
});

it('no two guides share a title or a description', () => {
  for (const pick of [(g: (typeof guides)[number]) => g.title, (g: (typeof guides)[number]) => g.description]) expect(new Set(guides.map(pick)).size).toBe(guides.length);
});

it('goes out a few at a time', () => {
  const days = new Map<string, number>();
  for (const guide of inOrder) { const day = guide.published!.slice(0, 10); days.set(day, (days.get(day) ?? 0) + 1); }
  expect(Math.max(...days.values())).toBeLessThanOrEqual(PAGES_PER_DAY);
});

it('the lists load posters and never a video', () => {
  for (const section of Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]) expect(guidePage(section, null, last.time) ?? '', section).not.toMatch(/<video|\.mp4/);
});

it('keeps the pictures and videos small', () => {
  const files = readdirSync('public/guides', { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => `${item.parentPath}/${item.name}`);
  for (const name of files) expect(statSync(name).size, name).toBeLessThanOrEqual(name.endsWith('.webp') ? 300 * KB : 4 * MB);
  expect(files.reduce((sum, name) => sum + statSync(name).size, 0)).toBeLessThan(120 * MB);
});

it('guides live on the website, not on the app address', async () => {
  expect(await nextConfig.redirects!()).toContainEqual({ source: '/examples/:path*', has: [{ type: 'host', value: new URL(APP_URL).hostname }], destination: `${SITE_URL}/examples/:path*`, permanent: false });
});
