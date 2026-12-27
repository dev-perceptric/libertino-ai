import { expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { makeTestApp, TEST_TOKEN, testConfig } from '../test/fakes.js';

const authed = (method: string) => ({ method, headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });

it('the private chat is closed unless it is opened on purpose', async () => {
  const env = { DATABASE_URL: 'x', REDIS_URL: 'x', CLERK_ISSUER: 'https://clerk.test', DEEPINFRA_API_KEY: 'x' };
  expect(loadConfig(env).chatOpen).toBe(false);
  expect(loadConfig({ ...env, CHAT_OPEN: '1' }).chatOpen).toBe(true);

  const app = makeTestApp({ config: { ...testConfig, chatOpen: false } });
  for (const path of ['/v1/chat', '/v1/images', '/v1/transcribe', '/v1/billing/checkout', '/v1/billing/crypto', '/sealed/v1/chat/completions', '/sealed/v1/audio/transcriptions']) {
    const response = await app.request(path, authed('POST'));
    expect([path, response.status, await response.json()]).toEqual([path, 410, { error: 'chat_closed' }]);
  }
  expect((await app.request('/sealed/status')).status).toBe(410);
  expect((await app.request('/healthz')).status).toBe(200);
  expect((await app.request('/v1/studio', authed('GET'))).status).toBe(200);
});
