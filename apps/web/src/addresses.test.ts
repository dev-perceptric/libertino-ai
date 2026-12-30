import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import nextConfig from '../next.config';
import { APP_URL, STUDIO_PATH } from './lib/addresses';

it('with the chat closed, the app address and old chat links lead to the studio', async () => {
  const redirects = await nextConfig.redirects!();
  const from = (source: string) => redirects.filter((r) => r.source === source);
  expect(from('/')).toEqual([{ source: '/', has: [{ type: 'host', value: new URL(APP_URL).hostname }], destination: STUDIO_PATH, permanent: false }]);
  expect(from('/chat/agent')).toEqual([{ source: '/chat/agent', destination: `${APP_URL}${STUDIO_PATH}`, permanent: false }]);
});

it('the public pages offer no adult writing', () => {
  for (const page of ['privacy', 'terms', 'rules', 'support']) {
    const text = readFileSync(`content/legal/${page}.md`, 'utf8');
    expect(text).not.toMatch(/adult sexual|consenting|sealed|\$18/i);
  }
});
