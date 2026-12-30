import { test, expect, type Page } from '@playwright/test';

const SITE = 'http://libertino.localhost:3100';
const APP = 'http://app.libertino.localhost:3100';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

const account = { userId: 'user_e2e', email: 'e2e@example.com', token: 'e2e-token' };

type Ev = Record<string, unknown> & { type: string };
const wire = (events: Ev[]) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const done: Ev = { type: 'done', inputTokens: 4, outputTokens: 6, remainingToday: 23 };

const setup = async (page: Page, events: Ev[] | (() => Ev[]), opts: { ageOk?: boolean; hold?: Promise<void> } = {}) => {
  await page.addInitScript(([s, ageOk]) => {
    if (!localStorage.getItem('libertino.e2e-account')) localStorage.setItem('libertino.e2e-account', s as string);
    if (ageOk) localStorage.setItem('libertino.age_ok', '1');
  }, [JSON.stringify(account), opts.ageOk ?? true] as const);
  await page.route('**/v1/chat', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    await opts.hold;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: wire(typeof events === 'function' ? events() : events) });
  });
};

// Sealed chat has its own tests in sealed.spec.ts.
test.beforeEach(async ({ page }) => {
  await page.route('**/sealed/status', (route) => route.fulfill({ status: 200, headers: CORS, json: { enabled: false, country: null } }));
});

const FREE_BILLING = { plan: 'free', card: true, crypto: true };
const PRO_BILLING = { plan: 'pro', source: 'stripe', periodEnd: '2027-01-16T00:00:00.000Z', renews: true, card: true, crypto: true };

// Answers the plan check. `next` can change the answer, to act out a payment landing.
const billingStatus = async (page: Page, answer: () => Record<string, unknown>) => {
  await page.route('**/v1/billing/status', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(answer()) });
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
  const gate = page.getByRole('dialog', { name: 'Welcome to Libertino' });
  await expect(gate).toBeVisible();
  await expect(gate).toContainText("Libertino is for adults 18 and over. By continuing you confirm you're 18+ and agree to the Terms.");
  await gate.getByRole('button', { name: 'Continue' }).click();
  await expect(gate).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Welcome to Libertino' })).toHaveCount(0);
});

test('legal pages render with the review banner removed from view', async ({ page }) => {
  await page.goto(`${SITE}/privacy`);
  await expect(page.getByText('We never store or log the words you give the studio or the captions of your posts.')).toBeVisible();
  await page.goto(`${SITE}/terms`);
  await expect(page.getByRole('heading', { name: 'Class-action waiver' })).toBeVisible();
  await page.goto(`${SITE}/rules`);
  await expect(page.getByRole('heading', { name: 'Never' })).toBeVisible();
  await page.goto(`${SITE}/support`);
  await expect(page.getByRole('heading', { name: 'Connecting your chat' })).toBeVisible();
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
  const other = { ...account, userId: 'user_other', email: 'other@example.com' };
  await page.evaluate((s) => localStorage.setItem('libertino.e2e-account', s), JSON.stringify(other));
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

  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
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

// Records what the page sends to the gateway, so a test can check it.
const captureChat = async (page: Page) => {
  const bodies: { model: string; messages: { content: string; images?: string[] }[] }[] = [];
  await page.route('**/v1/chat', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: wire([{ type: 'delta', text: 'Got it.' }, done]) });
  });
  return bodies;
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('a model can be picked from the list and is sent with the message', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => PRO_BILLING);
  const bodies = await captureChat(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Model: GLM 5.3 Flash' }).click();
  const menu = page.getByRole('menu', { name: 'Model' });
  await expect(menu.getByRole('menuitemradio')).toHaveCount(7);
  await menu.getByRole('menuitemradio', { name: /Kimi K3.1 Pro/ }).click();
  await expect(page.getByRole('button', { name: 'Model: Kimi K3.1 Pro' })).toBeVisible();
  await send(page, 'hi');
  await expect(page.getByText('Got it.')).toBeVisible();
  expect(bodies[0].model).toBe('kimi');
});

test('a picture and a text file go with the message and stay after reload', async ({ page }) => {
  await setup(page, [done]);
  const bodies = await captureChat(page);
  await page.goto('/');
  await page.getByTestId('attach-input').setInputFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: PNG },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('line one') },
  ]);
  await expect(page.getByRole('img', { name: 'Picture 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  await send(page, 'what is this');
  await expect(page.getByText('Got it.')).toBeVisible();
  const sent = bodies[0].messages.at(-1);
  expect(sent?.content).toBe('what is this\n\nFile: notes.txt\n```\nline one\n```');
  expect(sent?.images?.[0]).toMatch(/^data:image\/jpeg;base64,/);
  await expect(page.getByRole('img', { name: 'Picture 1 you sent' })).toBeVisible();
  await page.reload();
  await page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'what is this', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Picture 1 you sent' })).toBeVisible();
  await expect(page.getByText('notes.txt')).toBeVisible();
});

test('a file Libertino cannot read is refused with a reason', async ({ page }) => {
  await setup(page, [done]);
  await page.goto('/');
  await page.getByTestId('attach-input').setInputFiles([{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }]);
  await expect(page.getByText('clip.mp4: Libertino can read pictures')).toBeVisible();
});

test('a voice note becomes text in the message box', async ({ page }) => {
  // A silent fake microphone, so the real recorder runs without a device.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const out = ctx.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  });
  await setup(page, [done]);
  let audioType = '';
  await page.route('**/v1/transcribe', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    audioType = route.request().headers()['content-type'] ?? '';
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello from my voice' }) });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Message' }).fill('note:');
  await page.getByRole('button', { name: 'Talk instead of typing' }).click();
  await expect(page.getByText('0:0')).toBeVisible();
  await page.getByRole('button', { name: 'Stop and use recording' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('note: hello from my voice');
  expect(audioType).toMatch(/^audio\//);
});

test('a free account that picks a Pro model sees the Pro offer and keeps its model', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => FREE_BILLING);
  await page.goto('/');
  await page.getByRole('button', { name: 'Model: GLM 5.3 Flash' }).click();
  await page.getByRole('menu', { name: 'Model' }).getByRole('menuitemradio', { name: /Kimi K3.1 Pro/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Libertino Pro' });
  await expect(dialog.getByRole('radio', { name: /\$18 a month/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Model: GLM 5.3 Flash' })).toBeVisible();
});

test('Pay with card sends the chosen period and opens the payment page', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => FREE_BILLING);
  let sent: unknown = null;
  await page.route('**/v1/billing/checkout', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://pay.example.test/checkout' }) });
  });
  await page.route('https://pay.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Payment page</h1>' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Get Pro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Libertino Pro' });
  await dialog.getByRole('radio', { name: /Yearly/ }).click();
  await dialog.getByRole('button', { name: 'Pay with card' }).click();
  await expect(page.getByRole('heading', { name: 'Payment page' })).toBeVisible();
  expect(sent).toEqual({ period: 'year' });
});

test('coming back from a payment turns Pro on and hides Get Pro', async ({ page }) => {
  await setup(page, [done]);
  let checks = 0;
  await billingStatus(page, () => (++checks < 2 ? FREE_BILLING : PRO_BILLING));
  await page.goto('/?pro=welcome');
  await expect(page.getByText('Pro is on. Every model is open to you now.')).toBeVisible();
  await expect(page).toHaveURL(`${APP}/`);
  await expect(page.getByRole('button', { name: 'Get Pro' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Your Pro plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'You have Pro' });
  await expect(dialog.getByText('Renews on January 16, 2027.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Manage subscription' })).toBeVisible();
});

// ---- pictures ----

// A 1x1 PNG, enough for the browser to draw.
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const images = async (page: Page, answer: (body: Record<string, unknown>) => { status: number; body: unknown }) => {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/v1/images', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    const out = answer(body);
    return route.fulfill({ status: out.status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(out.body) });
  });
  return sent;
};

const describe = async (page: Page, text: string) => {
  await page.getByRole('button', { name: 'Create image' }).click();
  await page.getByRole('textbox', { name: 'Picture description' }).fill(text);
  await page.getByRole('button', { name: 'Make picture' }).click();
};

test('Create image makes a picture that stays after reload and can be downloaded', async ({ page }) => {
  await setup(page, [done]);
  const sent = await images(page, () => ({ status: 200, body: { image: TINY_PNG, remainingToday: 14 } }));
  await page.goto('/');
  await describe(page, 'a lighthouse at dusk');
  await expect(page.getByRole('img', { name: 'a lighthouse at dusk' })).toBeVisible();
  expect(sent).toEqual([{ prompt: 'a lighthouse at dusk', model: 'flux-schnell', size: 'square' }]);
  await expect(page.getByRole('link', { name: 'Download picture' })).toHaveAttribute('download', 'libertino-picture.png');
  // The chat is in the list once it's saved.
  const saved = page.getByRole('navigation', { name: 'Chats' }).getByRole('button', { name: 'a lighthouse at dusk', exact: true });
  await expect(saved).toBeVisible();
  await page.reload();
  await saved.click();
  await expect(page.getByRole('img', { name: 'a lighthouse at dusk' })).toBeVisible();
});

test('a blocked picture request shows a clear reason and nothing is drawn', async ({ page }) => {
  await setup(page, [done]);
  await images(page, () => ({ status: 422, body: { error: 'blocked', reason: 'policy' } }));
  await page.goto('/');
  await describe(page, 'something not allowed');
  await expect(page.getByText("This picture wasn't made because the request breaks Libertino's content rules.")).toBeVisible();
  await expect(page.locator('.made-picture img')).toHaveCount(0);
});

test('out of pictures today: the description goes back to the box and the banner says so', async ({ page }) => {
  await setup(page, [done]);
  await images(page, () => ({ status: 429, body: { error: 'quota_exceeded', resetAt: '2026-12-18T00:00:00.000Z' } }));
  await page.goto('/');
  await describe(page, 'one more fox');
  await expect(page.getByText(/You've used today's pictures/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Picture description' })).toHaveValue('one more fox');
});

test('a free account that picks a Pro picture size sees the Pro offer and keeps its size', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => FREE_BILLING);
  await page.goto('/');
  await page.getByRole('button', { name: 'Create image' }).click();
  await page.getByRole('button', { name: 'Picture size: Square' }).click();
  await page.getByRole('menuitemradio', { name: /Wide/ }).click();
  await expect(page.getByRole('dialog', { name: 'Libertino Pro' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Picture size: Square' })).toBeVisible();
});

test('a Pro account can make a wide picture with the detail model', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => PRO_BILLING);
  const sent = await images(page, () => ({ status: 200, body: { image: TINY_PNG, remainingToday: 999 } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Create image' }).click();
  await page.getByRole('button', { name: 'Picture model: Flux Fast' }).click();
  await page.getByRole('menuitemradio', { name: /Flux Detail/ }).click();
  await page.getByRole('button', { name: 'Picture size: Square' }).click();
  await page.getByRole('menuitemradio', { name: /Wide/ }).click();
  await page.getByRole('textbox', { name: 'Picture description' }).fill('a city at night');
  await page.getByRole('button', { name: 'Make picture' }).click();
  await expect(page.getByRole('img', { name: 'a city at night' })).toBeVisible();
  expect(sent).toEqual([{ prompt: 'a city at night', model: 'flux-dev', size: 'wide' }]);
});

test('new chats start on the model with the fewest refusals', async ({ page }) => {
  let body: Record<string, unknown> = {};
  await setup(page, [done]);
  page.on('request', (r) => {
    if (r.url().endsWith('/v1/chat') && r.method() === 'POST') body = r.postDataJSON() as Record<string, unknown>;
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Model: GLM 5.3 Flash' })).toBeVisible();
  await send(page, 'hi');
  await expect.poll(() => body.model).toBe('glm-flash');
});

test('the homepage draws every scene without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(SITE);
  await expect(page.locator('[data-figure=shift] path[d]').first()).toBeAttached();
  const colors = await page.locator('canvas[data-scene]').evaluateAll((all) =>
    all.map((el) => {
      const canvas = el as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      return new Set(new Uint32Array(data.buffer)).size;
    }),
  );
  expect(colors.length).toBeGreaterThan(20);
  expect(Math.min(...colors)).toBeGreaterThan(4);
  expect(errors).toEqual([]);
});

test('picking a word on the homepage shows its scene and something to ask', async ({ page }) => {
  await page.goto(SITE);
  await expect(page.locator('#mood-photo canvas')).toBeVisible();
  await page.getByRole('tab', { name: 'voices' }).click();
  await expect(page.locator('#mood-voice canvas')).toBeVisible();
  await expect(page.locator('#mood-photo canvas')).toBeHidden();
  await page.getByRole('tab', { name: 'voices' }).press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'songs' })).toBeFocused();
  await expect(page.getByRole('link', { name: /soul song/ })).toHaveAttribute('href', '/studio');
});

test('the words hold still while scrolling goes through every one of them', async ({ page }) => {
  await page.goto(SITE);
  const moods = page.locator('.moods');
  const { top, room } = await moods.evaluate((el) => {
    const pin = el.firstElementChild as HTMLElement;
    return { top: el.getBoundingClientRect().top + scrollY - 48, room: (el as HTMLElement).offsetHeight - pin.offsetHeight };
  });
  const seen: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top + ((i + 0.5) / 6) * room);
    await expect(moods.getByRole('tab').nth(i)).toHaveAttribute('aria-selected', 'true');
    seen.push(await moods.getByRole('tab', { selected: true }).innerText());
    expect(await moods.locator('.pin').evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(48);
  }
  expect(seen).toEqual(['photos', 'videos', 'voices', 'songs', 'ads', 'films']);
});

test('the model list shows one kind or maker at a time and can be searched', async ({ page }) => {
  await page.goto(SITE);
  const models = page.locator('#models'), shown = models.locator('.names li:not([hidden])');
  await expect(shown.first()).toHaveAttribute('data-kind', 'video');
  await models.getByRole('button', { name: /^Music/ }).click();
  await expect(shown.first()).toContainText('Lyria');
  await models.getByRole('searchbox').fill('nano banana');
  await expect(shown.first()).toContainText('Nano Banana');
  await expect(models.getByRole('button', { name: /^Everything/ })).toHaveAttribute('aria-pressed', 'true');
  await models.getByRole('button', { name: 'Recraft', exact: true }).click();
  await expect(models.getByRole('searchbox')).toHaveValue('');
  await expect(models.locator('.names li:not([hidden]):not([data-maker=recraft])')).toHaveCount(0);
  await expect(shown.first()).toContainText('Recraft');
  await models.getByRole('button', { name: 'Recraft', exact: true }).click();
  await expect(models.getByRole('button', { name: /^Video/ })).toHaveAttribute('aria-pressed', 'true');
  await models.getByRole('searchbox').fill('no such model');
  await expect(shown).toHaveCount(0);
  await expect(models.getByText('We couldn’t find a model')).toBeVisible();
});

test('a link that asks for yearly Pro opens the chat on it, once', async ({ page }) => {
  await setup(page, [done]);
  await billingStatus(page, () => FREE_BILLING);
  await page.goto(`${SITE}/chat/agent?pro=year`);
  await expect(page.getByRole('dialog').getByRole('radio', { name: /Yearly/ })).toBeChecked();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the homepage examples change by click and by arrow key', async ({ page }) => {
  await page.goto(SITE);
  await expect(page.getByText('photo of our new high-tops')).toBeVisible();
  await page.getByRole('tab', { name: 'Children’s story' }).click();
  await expect(page.getByText('a whale that carries a town')).toBeVisible();
  await expect(page.getByText('photo of our new high-tops')).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Launch film' })).toBeFocused();
  await expect(page.locator('#examples').getByRole('tabpanel')).toContainText('rocket taking off');
});

test('the homepage prices follow the amount people pick', async ({ page }) => {
  await page.goto(SITE);
  const pricing = page.locator('#pricing'), picture = pricing.getByRole('row', { name: /Nano Banana 3/ });
  await expect(pricing.getByText('500 credits')).toBeVisible();
  await expect(picture).toContainText('About 71');
  await pricing.getByRole('radio', { name: '$25' }).check();
  await expect(pricing.getByText('2,500 credits')).toBeVisible();
  await expect(pricing.getByRole('columnheader', { name: 'With $25' })).toBeVisible();
  await expect(picture).toContainText('About 357');
});

test('a homepage question opens its answer', async ({ page }) => {
  await page.goto(SITE);
  await expect(page.getByText('One credit is worth one cent')).toBeHidden();
  await page.getByText('How do credits work?').click();
  await expect(page.getByText('One credit is worth one cent')).toBeVisible();
});

test('the homepage shows at / and leads to the app', async ({ page }) => {
  await setup(page, [done]);
  await page.goto(SITE);
  await expect(page.getByRole('heading', { name: 'Just tell ChatGPT, Claude, Grok Bot or Codex what you want' })).toBeVisible();
  await expect(page.locator('[data-who] .on')).toHaveText('ChatGPT');
  await expect(page.locator('[data-who] .on')).toHaveText('Claude');
  await expect(page.locator('a[href="#"]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Describe what you’d like to make' }).click();
  await expect(page).toHaveURL(`${APP}/studio`);
  await expect(page.getByRole('heading', { name: 'Your gallery' })).toBeVisible();
});

test('on a phone, the model menu fits the screen and the Pro window opens over the chat list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, [done]);
  await billingStatus(page, () => FREE_BILLING);
  await page.goto('/');
  await page.getByRole('button', { name: 'Model: GLM 5.3 Flash' }).click();
  const menu = await page.getByRole('menu', { name: 'Model' }).boundingBox();
  expect(menu!.x).toBeGreaterThanOrEqual(0);
  expect(menu!.y).toBeGreaterThanOrEqual(0);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Open chats' }).click();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Get Pro' }).click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByRole('dialog', { name: 'Libertino Pro' })).toHaveCount(0);
});

test('a reply written by another model says so', async ({ page }) => {
  await setup(page, [{ type: 'delta', text: 'Here is your story.' }, { ...done, answeredBy: 'gpt-oss' }]);
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Message' }).fill('Write me a story');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Answered by GPT-OSS 120B')).toBeVisible();
});

test('each page has one address, and old links lead to the chat', async ({ page }) => {
  await setup(page, [done]);
  await page.goto(`${SITE}/chat/agent?pro=welcome`);
  await expect(page).toHaveURL(`${APP}/`);
  await page.goto(`${SITE}/login`);
  await expect(page).toHaveURL(`${APP}/`);
  await page.goto('/chat/agent');
  await expect(page).toHaveURL(`${APP}/`);
  await page.goto(`${SITE}/login?to=studio`);
  await expect(page).toHaveURL(`${APP}/studio`);
  await page.goto('/terms');
  await expect(page).toHaveURL(`${SITE}/terms`);
});

// Saves a chat at the old address the way the chat did before it moved.
const seedOld = async (page: Page, id: string, text: string) => {
  await page.goto(`${SITE}/terms`);
  await page.evaluate(async ([user, chatId, words]) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      // Dexie stores its version 1 as 10.
      const open = indexedDB.open(`libertino:${user}`, 10);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('keys', { keyPath: 'id' });
        open.result.createObjectStore('chats', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = { title: words, createdAt: 1, messages: [{ role: 'user', content: words }, { role: 'assistant', content: `About ${words}` }] };
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(body)));
    const write = db.transaction(['keys', 'chats'], 'readwrite');
    write.objectStore('keys').put({ id: 'device', key });
    write.objectStore('chats').put({ id: chatId, updatedAt: Date.now(), iv, data });
    await new Promise((resolve) => { write.oncomplete = resolve; });
    db.close();
  }, [account.userId, id, text]);
};
const oldCount = async (page: Page) => {
  await page.goto(`${SITE}/terms`);
  return page.evaluate((user) => new Promise<number>((resolve) => {
    const open = indexedDB.open(`libertino:${user}`);
    open.onsuccess = () => {
      const all = open.result.transaction('chats').objectStore('chats').count();
      all.onsuccess = () => { open.result.close(); resolve(all.result); };
    };
  }), account.userId);
};

test('chats saved at the old address come along once, and deleting them is final', async ({ page }) => {
  await setup(page, [done]);
  await seedOld(page, 'old-1', 'lighthouses');
  await page.goto('/');
  await expect(page.getByText('1 chat came along with you.')).toBeVisible();
  const list = page.getByRole('navigation', { name: 'Chats' });
  await list.getByRole('button', { name: 'lighthouses', exact: true }).click();
  await expect(page.getByText('About lighthouses')).toBeVisible();
  expect(await oldCount(page)).toBe(0);
  await page.goto('/');
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Delete all chats on this device' }).click();
  await expect(list.getByRole('button', { name: 'lighthouses', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled();
  await expect(list.getByRole('button', { name: 'lighthouses', exact: true })).toHaveCount(0);
});

test('when the old address cannot be reached, its chats stay there and the next visit brings them', async ({ page }) => {
  await setup(page, [done]);
  await seedOld(page, 'old-1', 'lighthouses');
  await page.route('**/move', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText("haven't come over to this address yet")).toBeVisible({ timeout: 30_000 });
  await page.unroute('**/move');
  await page.reload();
  await expect(page.getByText('1 chat came along with you.')).toBeVisible();
});

test('no other page can open the hidden page that holds old chats', async ({ page }) => {
  await page.goto(`${SITE}/terms`);
  const policy = await page.evaluate(async () => (await fetch('/move')).headers.get('content-security-policy'));
  expect(policy).toBe(`frame-ancestors ${APP}`);
});
