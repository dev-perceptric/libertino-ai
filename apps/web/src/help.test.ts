import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { accountsIn, NETWORKS, postsIn, SOCIAL_PLANS } from '@libertino/contracts';
import nextConfig from '../next.config';
import { helpPage } from './lib/help';
import { sitemap } from './lib/sitemap';

const TOOLS = 12;
// A tool and the name people see. Matches "registerTool('listen', {\n  title: 'Write down what is said'", rejects "registerPrompt('listen', {".
// Try it: https://regex101.com/?flavor=javascript&flags=g&regex=registerTool%5C%28%27%5Cw%2B%27%2C%20%5C%7B%5Cs%2Btitle%3A%20%27%28%5B%5E%27%5D%2B%29%27&testString=registerTool%28%27listen%27%2C%20%7B%0A%20%20title%3A%20%27Write%20down%20what%20is%20said%27
const TOOL_TITLES = /registerTool\('\w+', \{\s+title: '([^']+)'/g;
// A line in the list of contents. Matches '<li><a href="#for-admins"', rejects '<li><a href="/blog"'.
// Try it: https://regex101.com/?flavor=javascript&flags=g&regex=%3Cli%3E%3Ca%20href%3D%22%23%28%5B%5E%22%5D%2B%29%22&testString=%3Cli%3E%3Ca%20href%3D%22%23for-admins%22%0A%3Cli%3E%3Ca%20href%3D%22%2Fblog%22
const CONTENTS = /<li><a href="#([^"]+)"/g;

const words = readFileSync('content/help/claude.md', 'utf8'), html = helpPage('claude')!;
const gateway = (file: string): string => readFileSync(`../gateway/src/${file}`, 'utf8');
const missingFrom = (text: string, wanted: string[]): string[] => wanted.filter((one) => !text.includes(one));

it('names every tool in the connection, by the name Claude shows', () => {
  // The tools that make things come before edit_video, and this connection doesn't have them.
  const studio = gateway('studio/mcp.ts'), shared = studio.slice(studio.indexOf("registerTool('edit_video'")) + gateway('social/tools.ts');
  const titles = [...shared.matchAll(TOOL_TITLES)].map((m) => m[1]!);
  expect(titles).toHaveLength(TOOLS);
  expect(words).toContain(`has ${TOOLS} tools`);
  expect(missingFrom(words, titles.map((title) => `| ${title} |`))).toEqual([]);
});

it('tells the same prices and limits as the app', () => {
  const ids = Object.keys(SOCIAL_PLANS) as (keyof typeof SOCIAL_PLANS)[];
  const posts = ids.map((id) => `${SOCIAL_PLANS[id].name} comes with ${postsIn(id, 0).toLocaleString('en-US')}`);
  const plans = ids.map((id) => `${SOCIAL_PLANS[id].name} is $${SOCIAL_PLANS[id].dollars} a month for ${accountsIn(id, 0)}`);
  expect(missingFrom(words, [...plans, ...posts, ...Object.values(NETWORKS)])).toEqual([]);
});

it('links inside the page work, and the prompts can be copied', () => {
  const inside = [...html.matchAll(CONTENTS)].map((m) => m[1]!);
  expect(inside).toContain('for-admins');
  expect(missingFrom(html, inside.map((id) => `id="${id}"`))).toEqual([]);
  expect(html).toContain('data-copy');
});

it('is easy to find, and nothing else answers there', async () => {
  expect(sitemap(Date.now())).toContain('/help/claude<');
  expect(readFileSync('content/legal/support.md', 'utf8')).toContain('(/help/claude)');
  expect(helpPage('nothing')).toBeUndefined();
  expect(helpPage('../legal/privacy')).toBeUndefined();
  expect((await nextConfig.redirects!()).some((r) => r.source === '/help/:path*')).toBe(true);
});
