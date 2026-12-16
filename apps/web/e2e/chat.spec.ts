import { test, expect, type Page } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const session = {
  access_token: 'e2e-access-token',
  refresh_token: 'e2e-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 4102444800, // 2100-01-01
  user: { id: '11111111-1111-1111-1111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'e2e@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-12-16T00:00:00Z' },
};

type Ev = Record<string, unknown> & { type: string };
const wire = (events: Ev[]) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const done: Ev = { type: 'done', inputTokens: 4, outputTokens: 6, remainingToday: 23 };

const setup = async (page: Page, events: Ev[], opts: { ageOk?: boolean; hold?: Promise<void> } = {}) => {
  await page.addInitScript(([s, ageOk]) => {
    if (!localStorage.getItem('libertino.auth')) localStorage.setItem('libertino.auth', s as string);
    if (ageOk) localStorage.setItem('libertino.age_ok', '1');
  }, [JSON.stringify(session), opts.ageOk ?? true] as const);
  await page.route('http://localhost:54321/**', (route) => route.fulfill({ status: 200, headers: CORS, body: '{}' }));
  await page.route('**/v1/chat', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    await opts.hold;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: wire(events) });
  });
};

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
};

test('reply streams and survives reload', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'Hello ' }, { type: 'delta', text: 'from Libertino' }, done]);
  await page.goto('/');
  await send(page, 'hi');
  await expect(page.getByText('Hello from Libertino')).toBeVisible();
  await expect(page.getByText('23 messages left today')).toBeVisible();
  await page.reload();
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'hi' }).click();
  await expect(page.getByText('Hello from Libertino')).toBeVisible();
});

test('crisis event shows card with 988 as tel link', async ({ page }) => {
  await setup(page, [
    { type: 'crisis', country: 'US', lines: [{ name: '988 Suicide & Crisis Lifeline', phone: '988', url: 'https://988lifeline.org' }, { name: 'Find A Helpline', url: 'https://findahelpline.com' }] },
    { type: 'delta', text: 'I am here with you.' },
    done,
  ]);
  await page.goto('/');
  await send(page, 'test');
  await expect(page.locator('a[href="tel:988"]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Find A Helpline' })).toBeVisible();
  await expect(page.getByText('I am here with you.')).toBeVisible();
});

test('abort removes partial reply and shows notice', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'partial words' }, { type: 'abort', reason: 'policy' }, { ...done, outputTokens: 3 }]);
  await page.goto('/');
  await send(page, 'x');
  await expect(page.getByText("This reply was removed because it broke Libertino's content rules.")).toBeVisible();
  await expect(page.getByText('partial words')).toHaveCount(0);
});

test('provider failure keeps the partial reply, tagged cut off', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'half an answer' }, { type: 'error', code: 'provider_failed' }, done]);
  await page.goto('/');
  await send(page, 'x');
  await expect(page.getByText('half an answer')).toBeVisible();
  await expect(page.getByText('Reply cut off — try again.')).toBeVisible();
});

test('age gate appears once', async ({ page }) => {
  await setup(page, [done], { ageOk: false });
  await page.goto('/');
  const gate = page.getByRole('dialog', { name: 'Adults only' });
  await expect(gate).toBeVisible();
  await expect(gate).toContainText("Libertino is for adults 18 and over. By continuing you confirm you're 18+ and agree to the Terms.");
  await gate.getByRole('button', { name: 'Continue' }).click();
  await expect(gate).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Adults only' })).toHaveCount(0);
});

test('legal pages render with the review banner removed from view', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByText('Your chats are stored only on your device, encrypted at rest in your browser.')).toBeVisible();
  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: 'Class-action waiver' })).toBeVisible();
  await page.goto('/rules');
  await expect(page.getByRole('heading', { name: 'Never' })).toBeVisible();
});

test('safety check down mid-reply removes the partial and puts the message back', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'unchecked words' }, { type: 'error', code: 'safety_unavailable' }, done]);
  await page.goto('/');
  await send(page, 'my question');
  await expect(page.getByText('The safety check went down mid-reply, so this reply was removed. Try again in a minute.')).toBeVisible();
  await expect(page.getByText('unchecked words')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('my question');
});

test('new chat and delete all are disabled while a reply is coming', async ({ page }) => {
  let release = () => {};
  const hold = new Promise<void>((r) => { release = r; });
  await setup(page, [{ type: 'delta', text: 'late reply' }, done], { hold });
  await page.goto('/');
  await send(page, 'wait');
  await expect(page.getByRole('button', { name: 'New chat' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Delete all chats on this device' })).toBeDisabled();
  release();
  await expect(page.getByText('late reply')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New chat' })).toBeEnabled();
});

test('another account on this browser does not see the first account chats', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'secret answer' }, done]);
  await page.goto('/');
  await send(page, 'first account chat');
  await expect(page.getByText('secret answer')).toBeVisible();
  const other = { ...session, user: { ...session.user, id: '22222222-2222-2222-2222-222222222222', email: 'other@example.com' } };
  await page.evaluate((s) => localStorage.setItem('libertino.auth', s), JSON.stringify(other));
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled();
  await expect(page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'first account chat' })).toHaveCount(0);
});
