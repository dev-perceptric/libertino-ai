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

const setup = async (page: Page, events: Ev[] | (() => Ev[]), opts: { ageOk?: boolean; hold?: Promise<void> } = {}) => {
  await page.addInitScript(([s, ageOk]) => {
    if (!localStorage.getItem('libertino.auth')) localStorage.setItem('libertino.auth', s as string);
    if (ageOk) localStorage.setItem('libertino.age_ok', '1');
  }, [JSON.stringify(session), opts.ageOk ?? true] as const);
  await page.route('http://localhost:54321/**', (route) => route.fulfill({ status: 200, headers: CORS, body: '{}' }));
  await page.route('**/v1/chat', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    await opts.hold;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: wire(typeof events === 'function' ? events() : events) });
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
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'hi', exact: true }).click();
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
  await expect(page.getByText('Reply cut off.')).toBeVisible();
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
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Delete all chats on this device' })).toBeDisabled();
  await page.keyboard.press('Escape');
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

const chatList = (page: Page) => page.getByRole('navigation', { name: 'Chats' });

test('stop before any text puts the message back', async ({ page }) => {
  await setup(page, [done], { hold: new Promise<void>(() => {}) });
  await page.goto('/');
  await send(page, 'never mind');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('never mind');
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(page.locator('.bubble', { hasText: 'never mind' })).toHaveCount(0);
});

test('regenerate replaces the last reply', async ({ page }) => {
  let n = 0;
  await setup(page, () => [{ type: 'delta', text: `answer ${++n}` }, done]);
  await page.goto('/');
  await send(page, 'q');
  await expect(page.getByText('answer 1')).toBeVisible();
  await page.getByRole('button', { name: 'Regenerate reply' }).click();
  await expect(page.getByText('answer 2')).toBeVisible();
  await expect(page.getByText('answer 1')).toHaveCount(0);
  await page.reload();
  await chatList(page).getByRole('button', { name: 'q', exact: true }).click();
  await expect(page.getByText('answer 2')).toBeVisible();
});

test('search filters the chat list, and a chat can be renamed', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'ok' }, done]);
  await page.goto('/');
  await send(page, 'heist story');
  await expect(page.getByText('ok')).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await send(page, 'lease question');
  await expect(chatList(page).getByRole('button', { name: 'lease question', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search chats' }).fill('HEIST');
  await expect(chatList(page).getByRole('button', { name: 'heist story', exact: true })).toBeVisible();
  await expect(chatList(page).getByRole('button', { name: 'lease question', exact: true })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search chats' }).fill('');
  await page.getByRole('button', { name: 'Options for heist story' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Chat name' }).fill('Vault chapter');
  await page.keyboard.press('Enter');
  await expect(chatList(page).getByRole('button', { name: 'Vault chapter', exact: true })).toBeVisible();
});

test('export, delete all, then import brings the chats back', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'kept answer' }, done]);
  await page.goto('/');
  await send(page, 'keep me');
  await expect(page.getByText('kept answer')).toBeVisible();

  await page.getByRole('button', { name: 'Account menu' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export chats to a file' }).click();
  const file = await (await downloading).path();

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Delete all chats on this device' }).click();
  await expect(chatList(page).getByRole('button', { name: 'keep me', exact: true })).toHaveCount(0);

  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(page.getByText('Imported 1 chat.')).toBeVisible();
  await chatList(page).getByRole('button', { name: 'keep me', exact: true }).click();
  await expect(page.getByText('kept answer')).toBeVisible();
});

test('replies render markdown with a copyable code block', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'Use **this**:\n\n```js\nconsole.log(1)\n```' }, done]);
  await page.goto('/');
  await send(page, 'code please');
  await expect(page.locator('.reply strong')).toHaveText('this');
  await expect(page.getByRole('button', { name: 'Copy code' })).toBeVisible();
  await expect(page.locator('.code-block pre')).toContainText('console.log(1)');
});
