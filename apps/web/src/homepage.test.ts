import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { OUT, bundle } from '../homepage/build.mjs';

it('public/home.js matches the files it is built from', () => {
  expect(readFileSync(OUT, 'utf8') === bundle(), 'run: node homepage/build.mjs').toBe(true);
});
