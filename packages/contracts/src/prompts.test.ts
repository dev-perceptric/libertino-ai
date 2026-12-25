import { it, expect } from 'vitest';
import { BASE_SYSTEM_PROMPT } from './prompts.ts';

it('the base prompt allows adult sexual writing and keeps the hard lines', () => {
  expect(BASE_SYSTEM_PROMPT).not.toContain('sexual or erotic content of any kind');
  expect(BASE_SYSTEM_PROMPT).toContain('Sexual content between consenting adults is allowed');
  expect(BASE_SYSTEM_PROMPT).toContain('anyone under 18');
  expect(BASE_SYSTEM_PROMPT).toContain('without consent');
  expect(BASE_SYSTEM_PROMPT).toContain('real, named people');
});

it('the base prompt tells the model to write allowed content in full, without softening', () => {
  expect(BASE_SYSTEM_PROMPT).toContain('write it in full');
  expect(BASE_SYSTEM_PROMPT).toContain('Do not soften');
});

it('the base prompt keeps a reply in one language', () => {
  expect(BASE_SYSTEM_PROMPT).toContain("Reply in the language of the user's latest message");
});

it('when a request gives no details, the characters are clearly grown adults who want each other', () => {
  expect(BASE_SYSTEM_PROMPT).toContain('grown adults, 25 or older, who clearly want each other');
});
