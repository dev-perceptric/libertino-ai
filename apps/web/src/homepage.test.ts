import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { accountsIn, creditsFor, EXTRA_ACCOUNT_DOLLARS, NETWORKS, postsIn, SOCIAL_PLANS } from '@libertino/contracts';
import { OUTPUTS } from '../homepage/build.mjs';
import { FAMOUS, KINDS, MODELS, MONTH, PLANS, PRICES, SAMPLES, TIERS, TOTAL, NETWORKS as SHOWN } from '../homepage/content.mjs';

type Model = { name: string; maker: string; id: string };
const all = Object.values(MODELS as Record<string, Model[]>).flat();
const names = all.map((m) => m.name);

it('the built homepage matches the files it is built from', () => {
  for (const { file, build } of OUTPUTS) expect(readFileSync(file, 'utf8') === build(), `${file} is old. Run: node homepage/build.mjs`).toBe(true);
});

it('the homepage lists every model once', () => {
  const html = readFileSync(OUTPUTS[1]!.file, 'utf8');
  expect(TOTAL).toBeGreaterThan(200);
  expect(new Set(all.map((m) => m.maker + m.name)).size).toBe(TOTAL);
  expect(html.match(/<li data-kind=/g)).toHaveLength(TOTAL);
  expect(Object.keys(MODELS)).toEqual(KINDS.map(([kind]) => kind));
});

it('every logo on the homepage has its file', () => {
  const logos = [...new Set(readFileSync(OUTPUTS[1]!.file, 'utf8').match(/\/logos\/[\w.-]+/g))];
  expect(logos.length).toBeGreaterThan(30);
  for (const src of logos) expect(existsSync(new URL(`../public${src}`, import.meta.url)), `${src} is missing`).toBe(true);
});

it('the homepage only names models that are on the list', () => {
  for (const name of [...FAMOUS, ...PRICES.map(([, model]) => model), ...SAMPLES.map((s) => s.with)]) expect(names, `${name} is not on the list`).toContain(name);
});

// What each example costs us on OpenRouter or fal, in cents, from their prices on 2026-12-27.
const COST: Record<string, number> = {
  'A picture': 3.4,
  'A detailed picture': 6.7,
  'One minute of speech': 7.2,
  'A full song': 10,
  'A quick 5-second video': 20,
  'A 5-second video with sound': 25,
  'An 8-second video with sound': 60.5,
  'A 5-second video for an ad': 115.6,
};
it('every example shows the price the studio charges', () => {
  for (const [what, , credits] of PRICES as [string, string, number][]) expect(credits, what).toBe(creditsFor(COST[what]! / 100));
});

it('the plans and networks are the ones the app sells', () => {
  expect(TIERS.map((t) => t.id)).toEqual(['basic', ...Object.keys(SOCIAL_PLANS)]);
  for (const id of Object.keys(SOCIAL_PLANS) as (keyof typeof SOCIAL_PLANS)[]) {
    const tier = TIERS.find((t) => t.id === id)!, words = tier.points.join('\n');
    expect([tier.name, tier.dollars]).toEqual([SOCIAL_PLANS[id].name, SOCIAL_PLANS[id].dollars]);
    expect(words).toContain(`${accountsIn(id, 0)} connected social accounts`);
    expect(words).toContain(`${postsIn(id, 0).toLocaleString('en-US')} posts a month`);
  }
  expect(TIERS.at(-1)!.points.join()).toContain(`$${EXTRA_ACCOUNT_DOLLARS} a month each`);
  expect(Object.fromEntries((SHOWN as [string, string][]).map(([name, id]) => [id, name]))).toEqual(NETWORKS);
});

it('the two bills add up', () => {
  // The heading says nine.
  expect(PLANS).toHaveLength(9);
  const html = readFileSync(OUTPUTS[1]!.file, 'utf8').replaceAll('\u00a0', ' ');
  const plans = (PLANS as [string, string, number][]).reduce((sum, [, , dollars]) => sum + dollars, 0);
  const credits = (MONTH as [number, string, string][]).reduce((sum, [n, what]) => sum + n * (PRICES as [string, string, number][]).find((p) => p[0] === what)![2], 0);
  expect(html).toContain(`<span>Every month</span><b>$${Math.round(plans)}</b>`);
  expect(html).toContain(`<span>That month</span><b>$${(credits / 100).toFixed(2)}</b>`);
});
