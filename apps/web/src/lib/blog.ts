import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Marked, type Tokens } from 'marked';
import { settle } from '../../homepage/lines.mjs';
import { SITE_URL } from './addresses';

// The blog. Every post is a file in content/blog, and `published:` is the moment it goes live. The server looks at the
// clock each time someone asks, so a post appears at its time without a release. Before then it can't be opened, isn't
// listed anywhere, and links to it are plain words. A post without `published:` is a draft.

const CONTENT = path.join(process.cwd(), 'content');
const WORDS_A_MINUTE = 230;
const RELATED = 3;
export const POST_KINDS = { pricing: 'Pricing', best: 'Best tools', alternatives: 'Alternatives', compare: 'Comparisons' } as const;
type Kind = keyof typeof POST_KINDS;

export type Post = {
  slug: string; title: string; description: string; kind: Kind; published: string | null; time: number; checked: string;
  minutes: number; body: string; questions: [question: string, answer: string][]; related: string[]; shows: string[];
};

const list = (words = ''): string[] => words.split(',').map((s) => s.trim()).filter(Boolean);
const NEVER = Number.POSITIVE_INFINITY;

export const parsePost = (slug: string, source: string): Post => {
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!parts) throw new Error(`${slug}: the lines between --- at the top are missing`);
  const about = Object.fromEntries(parts[1]!.split('\n').map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));
  const need = (key: string): string => { if (!about[key]) throw new Error(`${slug}: "${key}:" is missing`); return about[key]; };
  const kind = need('kind') as Kind;
  if (!POST_KINDS[kind]) throw new Error(`${slug}: unknown kind "${kind}"`);
  const time = about.published ? Date.parse(about.published) : NEVER;
  if (Number.isNaN(time)) throw new Error(`${slug}: can't read the time in "published: ${about.published}"`);
  const [body = '', faq = ''] = parts[2]!.split(/^## FAQ$/m);
  return {
    slug, title: need('title'), description: need('desc'), kind, published: about.published ?? null, time, checked: need('checked'),
    minutes: Math.max(1, Math.round(parts[2]!.split(/\s+/).length / WORDS_A_MINUTE)), body: body.trim(),
    questions: [...faq.matchAll(/^### (.+)\n([\s\S]*?)(?=^### |(?![\s\S]))/gm)].map((m) => [m[1]!.trim(), m[2]!.trim()]),
    related: list(about.related), shows: list(about.shows),
  };
};

let posts: Post[] | null = null;
export const allPosts = (): Post[] => (posts ??= readdirSync(path.join(CONTENT, 'blog'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => parsePost(name.slice(0, -3), readFileSync(path.join(CONTENT, 'blog', name), 'utf8')))
  .sort((a, b) => b.time - a.time));

export const livePosts = (now: number): Post[] => allPosts().filter((post) => post.time <= now);

let shell: string | null = null;
const page = (head: string, main: string): string => {
  shell ??= readFileSync(path.join(CONTENT, 'blog.html'), 'utf8');
  return shell.replace('{{head}}', () => head).replace('{{main}}', () => settle(main));
};

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (text: string): string => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').replace(/^\s*(?:[-*]|\d+\.) /gm, '').replace(/\s+/g, ' ').trim();
export const headingId = (text: string): string => plain(text).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const day = (post: Post): string => new Date(`${post.published!.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
const cover = (post: Post): string => `/blog/covers/${post.slug}.webp`;
const picture = (post: Post, first = false): string => `<img src="${cover(post)}" alt="" width="1200" height="630"${first ? ' fetchpriority="high"' : ' loading="lazy"'}>`;
const json = (data: object): string => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c')}</script>`;
const PUBLISHER = { '@type': 'Organization', name: 'Libertino', url: `${SITE_URL}/` };

const headFor = (title: string, description: string, address: string, image: string | null, extra: string): string => [
  `<title>${esc(title)}</title>`,
  `<meta name="description" content="${esc(description)}">`,
  `<link rel="canonical" href="${SITE_URL}${address}">`,
  `<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${SITE_URL}${address}"><meta property="og:type" content="${image ? 'article' : 'website'}">`,
  image ? `<meta property="og:image" content="${SITE_URL}${image}"><meta name="twitter:card" content="summary_large_image">` : '',
  extra,
].filter(Boolean).join('\n');

// The homepage of each tool, as a picture. A numbered heading ("### 2. Kling AI") gets the picture of the tool it names,
// and a post without such a list names its tools in `shows:`. A tool with no picture yet is left out of the page.
// scripts/blog-screenshots.mjs takes the pictures.
export type Tool = { name: string; url: string; also?: string[] };
export const TOOLS = JSON.parse(readFileSync(path.join(CONTENT, 'blog-tools.json'), 'utf8')) as Record<string, Tool>;
const SLUGS = new Map(Object.entries(TOOLS).flatMap(([slug, tool]) => [tool.name, ...(tool.also ?? [])].map((name) => [name, slug] as const)));
export const toolIn = (heading: string): string | undefined => SLUGS.get(/^\d+\. (.+)$/.exec(heading)?.[1] ?? '');
export const hasPicture = (slug: string): boolean => existsSync(path.join(process.cwd(), 'public/blog/tools', `${slug}.webp`));
const homepage = (slug: string): string => {
  const { name, url } = TOOLS[slug]!, own = url.startsWith(SITE_URL);
  return `<figure class="site"><a href="${own ? '/' : esc(url)}"${own ? '' : ' target="_blank" rel="noopener nofollow"'}><img src="/blog/tools/${slug}.webp" alt="The ${esc(name)} website" width="1200" height="750" loading="lazy"></a><figcaption>${esc(name)}, ${new URL(url).hostname.replace(/^www\./, '')}</figcaption></figure>\n`;
};

// Two banners inside each post, besides the one at the foot of every page.
const BANNERS: Record<Kind, [title: string, text: string]> = {
  pricing: ['Pay for what you make, not for the month', 'Libertino starts at $5 with no subscription. You see the price before anything runs, and credits don’t expire.'],
  best: ['Try several models on one balance', 'Ask for a picture, a video, a voice or a song in the chat you already use. Start with $5, no subscription.'],
  alternatives: ['Try several models on one balance', 'Ask for a picture, a video, a voice or a song in the chat you already use. Start with $5, no subscription.'],
  compare: ['See for yourself with your own idea', 'Libertino has more than 200 AI models on one balance. Start with $5, no subscription, and see every price first.'],
};
const LAST_BANNER: [string, string] = ['Make your first one today', 'Connect Libertino to Claude, ChatGPT or another chat, then say what you want. You see the price before you agree to it.'];
const banner = ([title, text]: [string, string]): string => `<aside class="promo" aria-label="Libertino"><div><b>${title}</b><p>${text}</p></div><a href="/studio" class="btn">Start creating</a></aside>\n`;
// In a list of tools the first banner comes after the third tool. Elsewhere it comes before the third section.
const withBanner = (article: string, kind: Kind): string => {
  const at = article.search(/<h[23] id="[^"]+">4\. /);
  const sections = [...article.matchAll(/<h2 /g)].map((m) => m.index);
  const place = at > 0 ? at : (sections[2] ?? sections.at(-1) ?? article.length);
  return article.slice(0, place) + banner(BANNERS[kind]) + article.slice(place);
};

const writer = (live: Set<string>) => {
  const seen = new Map<string, number>();
  const markdown = new Marked({ gfm: true });
  markdown.use({
    renderer: {
      heading({ tokens, depth, text }: Tokens.Heading) {
        const base = headingId(text), times = (seen.get(base) ?? 0) + 1;
        seen.set(base, times);
        const tool = toolIn(text);
        return `<h${depth} id="${times > 1 ? `${base}-${times}` : base}">${this.parser.parseInline(tokens)}</h${depth}>\n${tool && hasPicture(tool) ? homepage(tool) : ''}`;
      },
      link({ href, tokens }: Tokens.Link) {
        const words = this.parser.parseInline(tokens), post = /^\/blog\/([a-z0-9-]+)\/?(#.*)?$/.exec(href);
        if (post) return live.has(post[1]!) ? `<a href="/blog/${post[1]}${post[2] ?? ''}">${words}</a>` : words;
        return `<a href="${esc(href)}"${href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${words}</a>`;
      },
      // Posts are written in Markdown only.
      html({ text }: Tokens.HTML | Tokens.Tag) { return esc(text); },
    },
  });
  return (text: string): string => (markdown.parse(text) as string).replace(/<table>/g, '<div class="wide" tabindex="0"><table>').replace(/<\/table>/g, '</table></div>');
};

const relatedTo = (post: Post, live: Post[]): Post[] => {
  const others = live.filter((other) => other.slug !== post.slug);
  const chosen = post.related.map((slug) => others.find((other) => other.slug === slug)).filter((other): other is Post => Boolean(other));
  return [...new Set([...chosen, ...others.filter((other) => other.kind === post.kind), ...others])].slice(0, RELATED);
};

const renderPost = (post: Post, live: Post[]): string => {
  const write = writer(new Set(live.map((other) => other.slug)));
  const shown = post.shows.filter(hasPicture).map(homepage), text = write(post.body), start = text.indexOf('<h2 ');
  const sites = shown.length > 1 ? `<div class="sites">${shown.join('')}</div>` : shown.join('');
  const article = withBanner(start < 0 ? text + sites : text.slice(0, start) + sites + text.slice(start), post.kind) + banner(LAST_BANNER);
  const jump = [...article.matchAll(/<h([23]) id="([^"]+)">(.*?)<\/h\1>/g)]
    .filter(([, level, , words]) => level === '2' || /^\d+\. /.test(words!))
    .map(([, level, id, words]) => `<li${level === '3' ? ' class="in"' : ''}><a href="#${id}">${words!.replace(/<[^>]+>/g, '')}</a></li>`).join('');
  const faq = post.questions.map(([question, answer]) => `<details><summary>${esc(question)}</summary>${write(answer)}</details>`).join('');
  const more = relatedTo(post, live);
  const address = `/blog/${post.slug}`;
  const trail = [['Home', '/'], ['Blog', '/blog'], [post.title, address]].map(([name, to], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE_URL}${to}` }));
  return page(
    headFor(`${post.title} | Libertino`, post.description, address, cover(post), [
      json({ '@type': 'BlogPosting', headline: post.title, description: post.description, image: SITE_URL + cover(post), datePublished: post.published, dateModified: post.published, author: PUBLISHER, publisher: PUBLISHER, mainEntityOfPage: SITE_URL + address }),
      json({ '@type': 'BreadcrumbList', itemListElement: trail }),
      post.questions.length > 0 ? json({ '@type': 'FAQPage', mainEntity: post.questions.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text: plain(text) } })) }) : '',
    ].join('')),
    `<div class="post-top"><div><nav aria-label="Where you are"><a href="/">Home</a><span>/</span><a href="/blog">Blog</a><span>/</span>${POST_KINDS[post.kind]}</nav><h1>${esc(post.title)}</h1><small>By the Libertino team, <time datetime="${post.published}">${day(post)}</time>. ${post.minutes} min read</small></div>${picture(post, true)}</div>
<div class="post"><nav class="jump" aria-labelledby="jump"><h2 id="jump">On this page</h2><ol>${jump}${faq ? '<li><a href="#faq">FAQ</a></li>' : ''}</ol></nav><article class="article">${article}${faq ? `<h2 id="faq">FAQ</h2><div class="faq">${faq}</div>` : ''}</article></div>
${more.length > 0 ? `<h2 class="next-top">Read next</h2><div class="next">${more.map((other) => `<a href="/blog/${other.slug}">${picture(other)}<h3>${esc(other.title)}</h3></a>`).join('')}</div>` : ''}`,
  );
};

const renderList = (live: Post[]): string => {
  const about = 'What AI video, picture, voice and music tools really cost, and which one suits your work.';
  const sorts = [['all', 'All'], ...Object.entries(POST_KINDS)].map(([kind, name]) => `<button type="button" data-kind="${kind}" aria-pressed="${kind === 'all'}">${name}</button>`).join('');
  return page(
    headFor('Blog: AI Creative Tools and Their Prices | Libertino', about, '/blog', null, json({ '@type': 'Blog', name: 'The Libertino blog', url: `${SITE_URL}/blog`, publisher: PUBLISHER })),
    `<div class="blog-top"><h1>The Libertino blog</h1><p>${about}</p></div>
<div class="sorts" role="group" aria-label="Kind of post">${sorts}<label><span class="sr">Search the posts</span><input type="search" placeholder="Search the posts" autocomplete="off"></label></div>
<ul class="posts">${live.map((post, i) => `<li data-kind="${post.kind}"><a href="/blog/${post.slug}">${picture(post, i === 0)}<div><h2>${esc(post.title)}</h2><p>${esc(post.description)}</p><small>${day(post)}. ${post.minutes} min read</small></div></a></li>`).join('')}</ul>
<p class="no-posts"${live.length > 0 ? ' hidden' : ''}>We couldn’t find a post for that. Try a shorter word, such as “video”.</p>`,
  );
};

// A page only changes when another post goes live, so each is made once until then.
let made: { count: number; pages: Map<string, string> } = { count: -1, pages: new Map() };

/** The blog's page for a slug, or the list for null. Undefined when there's no such post yet. */
export const blogPage = (slug: string | null, now: number): string | undefined => {
  const live = livePosts(now);
  if (made.count !== live.length) made = { count: live.length, pages: new Map() };
  const key = slug ?? '', ready = made.pages.get(key);
  if (ready) return ready;
  const post = live.find((other) => other.slug === slug);
  if (slug !== null && !post) return undefined;
  const html = post ? renderPost(post, live) : renderList(live);
  made.pages.set(key, html);
  return html;
};

const PAGES = ['/', '/privacy', '/terms', '/rules', '/support'];
export const sitemap = (now: number): string => {
  const live = livePosts(now);
  const line = (address: string, changed?: string) => `<url><loc>${SITE_URL}${address}</loc>${changed ? `<lastmod>${changed}</lastmod>` : ''}</url>`;
  const lines = [...PAGES.map((address) => line(address)), line('/blog', live[0]?.published ?? undefined), ...live.map((post) => line(`/blog/${post.slug}`, post.published!))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${lines.join('\n')}\n</urlset>\n`;
};
