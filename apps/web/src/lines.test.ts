import { expect, it } from 'vitest';
import { hold, settle } from '../homepage/lines.mjs';

// Shows held words with "_" between them.
const shown = (text: string): string => text.replaceAll('\u00a0', '_');

it('holds words together that belong together', () => {
  expect(shown(hold('Access 200+ AI models for creative work without leaving the conversation.'))).toContain(' for_creative_work without ');
  expect(shown(hold('One photo becomes a whole photoshoot'))).toMatch(/becomes a_whole_photoshoot$/);
  expect(shown(hold('An 8-second video with Kling 4.0 costs $29 a month'))).toMatch(/^An_8-second_video .*Kling_4\.0.* \$29_a_month$/);
});

it('never makes a run of words too long for a phone', () => {
  for (const run of hold('Send it to the end of the first of each month for a team of five at the office').split(' ')) expect(run.length, run).toBeLessThanOrEqual(19);
});

it('keeps text that already holds words, and only changes spaces', () => {
  expect(hold('to\u00a0know more of the thing')).toBe('to\u00a0know more of the thing');
  const text = ' Paste a link to your product, or send a photo. ';
  expect(hold(text).replaceAll('\u00a0', ' ')).toBe(text);
});

it('leaves tags, attributes, code and scripts alone', () => {
  const html = '<p title="a link to a page">Go to <a href="/a b">the page</a></p><pre>a b of c</pre><script>const a = "for a b";</script>';
  expect(shown(settle(html))).toBe('<p title="a link to a page">Go to <a href="/a b">the_page</a></p><pre>a b of c</pre><script>const a = "for a b";</script>');
});

it('starts a new line after the colon in a heading, and keeps hyphenated words whole', () => {
  expect(shown(settle('<h2>Suno Pricing: Songs per Plan</h2>'))).toBe('<h2><span class="part">Suno Pricing:</span> <span class="part">Songs per_Plan</span></h2>');
  expect(settle('<h1>13 Best Pay-as-You-Go Tools</h1>')).toContain('<span class="nowrap">Pay-as-You-Go</span>');
});
