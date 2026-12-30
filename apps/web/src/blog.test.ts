import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import nextConfig from '../next.config';
import { allPosts, blogPage, hasPicture, livePosts, parsePost, toolIn, TOOLS } from './lib/blog';
import { sitemap } from './lib/sitemap';
import { APP_URL, SITE_URL } from './lib/addresses';

const posts = allPosts();
const scheduled = posts.filter((post) => post.published).sort((a, b) => a.time - b.time);
const first = scheduled[0]!, second = scheduled[1]!, last = scheduled.at(-1)!;
const MINUTE = 60_000;

it('a post appears at its time and not before', () => {
  expect(blogPage(first.slug, first.time - 1)).toBeUndefined();
  expect(blogPage(null, first.time - 1)).not.toContain(`/blog/${first.slug}`);
  expect(sitemap(first.time - 1)).not.toContain(first.slug);

  expect(blogPage(first.slug, first.time)).toContain(`<link rel="canonical" href="${SITE_URL}/blog/${first.slug}">`);
  expect(blogPage(null, first.time)).toContain(`/blog/${first.slug}`);
  expect(sitemap(first.time)).toContain(`${SITE_URL}/blog/${first.slug}`);
  expect(blogPage(second.slug, first.time)).toBeUndefined();
});

it('nothing live names the address of a post that is still to come', () => {
  for (const now of [first.time, scheduled[Math.floor(scheduled.length / 2)]!.time]) {
    const live = new Set(livePosts(now).map((post) => post.slug));
    for (const slug of live) {
      const linked = [...blogPage(slug, now)!.matchAll(/href="\/blog\/([a-z0-9-]+)/g)].map((m) => m[1]!);
      expect(linked.filter((other) => !live.has(other)), slug).toEqual([]);
    }
  }
});

it('every link between posts leads to a post, and every post has its cover', () => {
  const slugs = new Set(posts.map((post) => post.slug));
  for (const post of posts) {
    const linked = [...post.body.matchAll(/\]\(\/blog\/([^)#/]+)/g)].map((m) => m[1]!);
    expect([...linked, ...post.related].filter((slug) => !slugs.has(slug)), post.slug).toEqual([]);
    expect(existsSync(`public/blog/covers/${post.slug}.webp`), `${post.slug} has no cover`).toBe(true);
  }
});

it('three to five posts go out every day, never two at once', () => {
  const days = Object.groupBy(scheduled, (post) => post.published!.slice(0, 10)), byDay = Object.values(days).map((list) => list!.length);
  expect(byDay.every((count) => count >= 3 && count <= 5), byDay.join()).toBe(true);
  const dates = Object.keys(days).map((date) => Date.parse(date));
  expect(dates.slice(1).every((date, i) => date - dates[i]! === 24 * 60 * MINUTE), 'a day has no post').toBe(true);
  const gaps = scheduled.slice(1).map((post, i) => post.time - scheduled[i]!.time);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(30 * MINUTE);
});

it('from December 29, 2026 each third of the day (00-08, 08-16, 16-24) has a post', () => {
  const days = Object.groupBy(scheduled.filter((post) => post.published! >= '2026-12-29'), (post) => post.published!.slice(0, 10));
  for (const [date, list] of Object.entries(days)) {
    expect(new Set(list!.map((post) => Math.floor(Number(post.published!.slice(11, 13)) / 8))).size, date).toBe(3);
  }
});

it('a list has 12 to 15 tools, numbered in order, and its title says how many', () => {
  for (const post of posts.filter((other) => other.kind === 'best' || other.kind === 'alternatives')) {
    const numbers = [...post.body.matchAll(/^###? (\d+)\. /gm)].map((m) => Number(m[1]));
    expect(numbers, post.slug).toEqual(numbers.map((_, i) => i + 1));
    expect(numbers.length, post.slug).toBeGreaterThanOrEqual(12);
    expect(numbers.length, post.slug).toBeLessThanOrEqual(15);
    expect(post.title, post.slug).toMatch(new RegExp(`^${numbers.length} `));
  }
});

it('every page is whole once all posts are live', () => {
  for (const post of livePosts(last.time)) {
    const html = blogPage(post.slug, last.time)!;
    expect(html, post.slug).toContain('"@type":"FAQPage"');
    expect(html, post.slug).not.toMatch(/\{\{|undefined/);
  }
});

it('every post names the tools it is about, and each is on the list', () => {
  for (const post of posts) {
    const headings = [...post.body.matchAll(/^###? (\d+\. .+)$/gm)].map((m) => m[1]!);
    expect(headings.filter((heading) => !toolIn(heading)), post.slug).toEqual([]);
    expect(post.shows.filter((slug) => !TOOLS[slug]), post.slug).toEqual([]);
    expect(headings.length + post.shows.length, `${post.slug} needs a numbered list or "shows:"`).toBeGreaterThan(0);
  }
});

it('a post shows the homepage of each of its tools once, and two banners', () => {
  for (const post of livePosts(last.time)) {
    const html = blogPage(post.slug, last.time)!;
    const named = [...post.body.matchAll(/^###? (\d+\. .+)$/gm)].map((m) => toolIn(m[1]!)!);
    const wanted = [...post.shows, ...named].filter(hasPicture).sort();
    expect([...html.matchAll(/src="\/blog\/tools\/([a-z0-9-]+)\.webp"/g)].map((m) => m[1]!).sort(), post.slug).toEqual(wanted);
    expect(html.match(/<aside class="promo"/g), post.slug).toHaveLength(2);
  }
});

it('a post with a broken top is refused', () => {
  expect(() => parsePost('x', 'no top')).toThrow('missing');
  expect(() => parsePost('x', '---\ntitle: A\ndesc: B\nkind: best\nchecked: 2026-12-27\npublished: soon\n---\nHi')).toThrow('published');
});

it('the blog lives on the website, not on the app address', async () => {
  expect(await nextConfig.redirects!()).toContainEqual({ source: '/blog/:path*', has: [{ type: 'host', value: new URL(APP_URL).hostname }], destination: `${SITE_URL}/blog/:path*`, permanent: false });
});
