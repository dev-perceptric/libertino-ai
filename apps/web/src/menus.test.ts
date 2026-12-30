import { expect, it } from 'vitest';
import { blogPage } from './lib/blog';
import { allGuides, guidePage, liveGuides, pathOf, sectionsWith } from './lib/guides';
import { homepage } from './lib/homepage';
import { withMenus } from './lib/menus';

const DAY = 86_400_000;
const FIRST = Date.parse('2026-12-30T12:00-05:00'), LAST = Math.max(...allGuides().filter((guide) => guide.published).map((guide) => guide.time));
const links = (html: string): string[] => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]!);
const guidesIn = (html: string): string[] => links(html).filter((to) => /^\/(examples|for|tools|how-to|tests|models)\b/.test(to));

it('no page links to a guide before it is live', () => {
  for (let now = FIRST; now <= LAST + DAY; now += DAY) {
    const live = liveGuides(now), pages = [...live.map(pathOf), ...sectionsWith(live).map((section) => `/${section}`)];
    for (const html of [homepage(), blogPage(null, now)!, guidePage('examples', null, now)!]) {
      const done = withMenus(html, now);
      for (const to of guidesIn(done)) expect(pages, new Date(now).toISOString()).toContain(to);
      expect(done).not.toMatch(/data-live|data-else|<!--(shots|posts)|href=""|<div class="col"><b>[^<]*<\/b><\/div>/);
    }
  }
});

it('every page a menu or section names is a real guide', () => {
  const real = new Set([...allGuides().map(pathOf), '/tools', '/examples', '/for', '/how-to', '/tests', '/models']);
  const named = [...homepage().matchAll(/href="([^"]+)"[^>]* data-live=/g)].map((m) => m[1]!);
  expect(named.length).toBeGreaterThan(50);
  for (const to of named) expect(real).toContain(to);
});

it('every link to a section of the homepage has that section', () => {
  const html = homepage();
  for (const to of links(withMenus(html, FIRST)).filter((to) => to.startsWith('#'))) expect(html, to).toContain(`id="${to.slice(1)}"`);
});

it('from the homepage, the list with every live guide is one step away', () => {
  const now = LAST + DAY, home = withMenus(homepage(), now);
  for (const section of sectionsWith(liveGuides(now))) {
    expect(links(home)).toContain(`/${section}`);
    const list = links(guidePage(section, null, now)!);
    for (const guide of liveGuides(now).filter((one) => one.section === section)) expect(list).toContain(pathOf(guide));
  }
});

it('a menu with nothing in it yet is a plain link', () => {
  const before = withMenus(homepage(), Date.parse('2026-12-30T00:00Z'));
  expect(before).toContain('<a href="#who">Who it’s for</a>');
  expect(withMenus(homepage(), LAST)).toContain('data-menu="jobs"');
});
