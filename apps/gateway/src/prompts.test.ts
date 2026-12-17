import { it, expect } from 'vitest';
import { BASE_SYSTEM_PROMPT } from './prompts.js';

it('the base prompt allows adult sexual writing and keeps the hard lines', () => {
  expect(BASE_SYSTEM_PROMPT).not.toContain('sexual or erotic content of any kind');
  expect(BASE_SYSTEM_PROMPT).toContain('Sexual content between consenting adults is allowed');
  expect(BASE_SYSTEM_PROMPT).toContain('anyone under 18');
  expect(BASE_SYSTEM_PROMPT).toContain('without consent');
  expect(BASE_SYSTEM_PROMPT).toContain('real, named people');
});
