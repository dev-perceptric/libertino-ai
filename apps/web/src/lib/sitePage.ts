import { readFileSync } from 'node:fs';
import path from 'node:path';
import { settle } from '../../homepage/lines.mjs';
import { SITE_URL } from './addresses';

// What the blog and the guide pages share: the page around them, the tags in the head and the small text helpers.

export const CONTENT = path.join(process.cwd(), 'content');

let shell: string | null = null;
export const page = (head: string, main: string): string => {
  shell ??= readFileSync(path.join(CONTENT, 'blog.html'), 'utf8');
  return shell.replace('{{head}}', () => head).replace('{{main}}', () => settle(main));
};

export const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const plain = (text: string): string => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').replace(/^\s*(?:[-*]|\d+\.) /gm, '').replace(/\s+/g, ' ').trim();
export const headingId = (text: string): string => plain(text).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const json = (data: object): string => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c')}</script>`;
export const PUBLISHER = { '@type': 'Organization', name: 'Libertino', url: `${SITE_URL}/` };

export const headFor = (title: string, description: string, address: string, image: string | null, extra: string): string => [
  `<title>${esc(title)}</title>`,
  `<meta name="description" content="${esc(description)}">`,
  `<link rel="canonical" href="${SITE_URL}${address}">`,
  `<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${SITE_URL}${address}"><meta property="og:type" content="${image ? 'article' : 'website'}">`,
  image ? `<meta property="og:image" content="${SITE_URL}${image}"><meta name="twitter:card" content="summary_large_image">` : '',
  extra,
].filter(Boolean).join('\n');
