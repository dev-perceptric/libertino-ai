import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SITE_URL } from './addresses';
import { guideWriter } from './guides';
import { CONTENT, esc, headFor, json, page } from './sitePage';

// Help pages for one connection, such as the one in Claude's directory. Each is content/help/<slug>.md and is always live.

// The details between two "---" lines, then the text. Matches "---\ntitle: A\n---\nHello", rejects "Hello".
// Try it: https://regex101.com/?flavor=javascript&flags=&regex=%5E---%5Cn%28%5B%5Cs%5CS%5D%2A%3F%29%5Cn---%5Cn%28%5B%5Cs%5CS%5D%2A%29%24&testString=---%0Atitle%3A%20A%0A---%0AHello
const PARTS = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
// A main heading with its id. Matches '<h2 id="cost">Cost</h2>', rejects '<h3 id="cost">Cost</h3>'.
// Try it: https://regex101.com/?flavor=javascript&flags=g&regex=%3Ch2%20id%3D%22%28%5B%5E%22%5D%2B%29%22%3E%28.%2A%3F%29%3C%5C%2Fh2%3E&testString=%3Ch2%20id%3D%22cost%22%3ECost%3C%2Fh2%3E%0A%3Ch3%20id%3D%22cost%22%3ECost%3C%2Fh3%3E
const HEADINGS = /<h2 id="([^"]+)">(.*?)<\/h2>/g;
// The end of an address, so nobody can ask for a file elsewhere. Matches "claude", rejects "../legal/privacy".
// Try it: https://regex101.com/?flavor=javascript&flags=&regex=%5E%5Ba-z0-9-%5D%2B%24&testString=claude
const SLUG = /^[a-z0-9-]+$/;

const render = (slug: string, source: string): string => {
  const parts = PARTS.exec(source);
  const about = Object.fromEntries((parts?.[1] ?? '').split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]));
  if (!parts || !about.title || !about.desc || !about.checked) throw new Error(`help/${slug}: it needs a title, desc and checked at the top`);
  const article = guideWriter(slug, () => true)(parts[2]!.trim()), address = `/help/${slug}`;
  const jump = [...article.matchAll(HEADINGS)].map(([, id, words]) => `<li><a href="#${id}">${words}</a></li>`).join('');
  const checked = new Date(`${about.checked}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  const trail = [['Home', '/'], ['Support', '/support'], [about.title, address]].map(([name, to], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE_URL}${to}` }));
  return page(
    headFor(`${about.title} | Libertino`, about.desc, address, null, json({ '@type': 'BreadcrumbList', itemListElement: trail })),
    `<div class="blog-top"><h1>${esc(about.title)}</h1><p>${esc(about.desc)}</p></div>
<div class="post"><nav class="jump" aria-labelledby="jump"><h2 id="jump">On this page</h2><ol>${jump}</ol></nav><article class="article">${article}<p><small>Last checked on ${checked}.</small></p></article></div>`,
  );
};

const made = new Map<string, string>();
/** A help page, or undefined when there's none with that name. */
export const helpPage = (slug: string): string | undefined => {
  if (!SLUG.test(slug)) return undefined;
  const file = path.join(CONTENT, 'help', `${slug}.md`);
  if (!made.has(slug) && existsSync(file)) made.set(slug, render(slug, readFileSync(file, 'utf8')));
  return made.get(slug);
};
