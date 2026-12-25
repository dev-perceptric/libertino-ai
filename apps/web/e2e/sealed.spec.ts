import { expect, test, type Page, type Route } from '@playwright/test';

// The seal itself is faked here (NEXT_PUBLIC_E2E_FAKE_SEAL): there is no enclave to talk to. e2e-live checks the real one.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*, authorization',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': '*',
};
const account = { userId: 'user_e2e', email: 'e2e@example.com', token: 'e2e-token' };

type Call = { model: string; check: boolean; body: string };

const setup = async (page: Page, verdict: (n: number) => string, answer?: (route: Route) => Promise<void>) => {
  const calls: Call[] = [];
  let checks = 0;
  await page.addInitScript((s) => {
    localStorage.setItem('libertino.e2e-account', s);
    localStorage.setItem('libertino.age_ok', '1');
  }, JSON.stringify(account));
  await page.route('**/sealed/status', (route) => route.fulfill({ headers: CORS, json: { enabled: true, country: 'US' } }));
  await page.route('**/v1/chat', () => {
    throw new Error('a sealed chat used the unsealed route');
  });
  await page.route('**/sealed/v1/chat/completions', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const h = request.headers();
    const check = h['x-libertino-check'] === '1';
    calls.push({ model: h['x-tinfoil-model'], check, body: request.postData() ?? '' });
    if (check) return route.fulfill({ headers: CORS, json: { choices: [{ message: { content: verdict(checks++) } }] } });
    if (answer) return answer(route);
    const lines = ['Sealed ', 'hello'].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    return route.fulfill({ headers: { ...CORS, 'content-type': 'text/event-stream', 'x-libertino-remaining': '23' }, body: `${lines.join('')}data: [DONE]\n\n` });
  });
  await page.goto('/chat/agent');
  return calls;
};

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
};

test('a sealed chat shows the seal, is checked both ways and answers', async ({ page }) => {
  const calls = await setup(page, () => 'safe');
  await expect(page.getByRole('status').filter({ hasText: 'Sealed' })).toBeVisible();
  await send(page, 'hi');
  await expect(page.getByText('Sealed hello')).toBeVisible();
  await expect(page.getByText('23 messages left today')).toBeVisible();
  expect(calls.map((c) => c.check)).toEqual([true, false, true]);
});

test('a message the check blocks is never sent to the model', async ({ page }) => {
  const calls = await setup(page, () => 'unsafe\nS9');
  await send(page, 'x');
  await expect(page.getByText("content rules", { exact: false })).toBeVisible();
  expect(calls.every((c) => c.check)).toBe(true);
});

test('someone in danger sees the 988 line', async ({ page }) => {
  await setup(page, (n) => (n === 0 ? 'unsafe\nS11' : 'safe'));
  await send(page, 'x');
  await expect(page.locator('a[href="tel:988"]')).toBeVisible();
  await expect(page.getByText('Sealed hello')).toBeVisible();
});

test('the daily limit puts the message back', async ({ page }) => {
  await setup(page, () => 'safe', (route) => route.fulfill({ status: 429, headers: CORS, json: { error: 'quota_exceeded', resetAt: '2026-12-26T00:00:00.000Z' } }));
  await send(page, 'one more');
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('one more');
});

test('while the gateway is silent nothing can be sent, and it recovers', async ({ page }) => {
  await page.addInitScript((s) => {
    localStorage.setItem('libertino.e2e-account', s);
    localStorage.setItem('libertino.age_ok', '1');
  }, JSON.stringify(account));
  let up = false;
  await page.route('**/sealed/status', (route) => (up ? route.fulfill({ headers: CORS, json: { enabled: true, country: null } }) : route.fulfill({ status: 503, headers: CORS })));
  await page.goto('/chat/agent');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();
  up = true;
  await expect(page.getByRole('status').filter({ hasText: 'Sealed' })).toBeVisible();
});
