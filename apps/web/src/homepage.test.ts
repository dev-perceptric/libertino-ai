import { readFileSync } from 'node:fs';
import { IMAGE_LIMITS, MAX_IMAGES_PER_MESSAGE, MODELS, PLAN_LIMITS, SEALED_MODELS } from '@libertino/contracts';
import { expect, it } from 'vitest';
import { OUTPUTS } from '../homepage/build.mjs';
import { LIMITS, MODELS as SHOWN } from '../homepage/content.mjs';
import { MAX_FILES_PER_MESSAGE } from './lib/attachments';

it('the built homepage matches the files it is built from', () => {
  for (const { file, build } of OUTPUTS) expect(readFileSync(file, 'utf8') === build(), `${file} is old. Run: node homepage/build.mjs`).toBe(true);
});

it('the homepage lists the models people really get', () => {
  const listed = (models: readonly { name: string; hint: string; pro: boolean }[]) => models.map((m) => [m.name, m.hint, m.pro]);
  expect(SHOWN.open).toEqual(listed(MODELS));
  expect(SHOWN.sealed).toEqual(listed(SEALED_MODELS));
});

it('the homepage shows the real limits', () => {
  const shown = Object.fromEntries(LIMITS.map(([what, free, pro]) => [what, [free, pro].map((n) => Number(n?.replace(/\D/g, '')))]));
  const { free, pro } = PLAN_LIMITS;
  expect(shown['Messages a day']).toEqual([free.messagesPerDay, pro.messagesPerDay]);
  expect(shown['Pictures a day']).toEqual([IMAGE_LIMITS.free.perDay, IMAGE_LIMITS.pro.perDay]);
  expect(shown['Picture shapes']).toEqual([IMAGE_LIMITS.free.sizes.length, IMAGE_LIMITS.pro.sizes.length]);
  expect(shown['Photos in a message']).toEqual([MAX_IMAGES_PER_MESSAGE, MAX_IMAGES_PER_MESSAGE]);
  expect(shown['Files in a message']).toEqual([MAX_FILES_PER_MESSAGE, MAX_FILES_PER_MESSAGE]);
});
