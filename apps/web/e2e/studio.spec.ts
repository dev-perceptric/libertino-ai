import type { Creation, CreationList, CreditHistory, CreditLine, SocialInfo, SocialPost, StudioInfo } from '@libertino/contracts';
import { expect, test, type Page } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const creation = (id: string, more: Partial<Creation> = {}): Creation => ({
  id, kind: 'image', source: 'model', model: 'google/veo-3.1-lite', status: 'done', credits: 7, refunded: false, url: `http://localhost:3999/files/${id}.png`, mime: 'image/png',
  seconds: null, width: 1, height: 1, problem: null, createdAt: '2026-12-27T10:00:00.000Z', expiresAt: '2027-01-26T10:00:00.000Z', ...more,
});

// Plays the gateway. Tests change `state` to act out what happens on the server.
const setup = async (page: Page, more: Partial<StudioInfo> = {}) => {
  const state = {
    info: { open: true, credits: 0, card: true, crypto: true, connectUrl: 'https://api.libertino.chat/mcp', ...more } as StudioInfo,
    creations: [] as Creation[],
    older: [] as Creation[],
    bought: null as unknown,
    uploadProblem: null as string | null,
    social: { open: false, card: true, plan: null, postsUsed: 0, accounts: [], upcoming: [] } as SocialInfo,
    // What the social buttons sent, and what the next one answers instead of working.
    asked: [] as unknown[],
    socialProblem: null as string | null,
    history: { lines: [], next: null, used: [] } as CreditHistory,
    olderLines: [] as CreditLine[],
    posts: [] as SocialPost[],
    postsDown: false,
  };
  await page.addInitScript(() => {
    localStorage.setItem('libertino.e2e-account', JSON.stringify({ userId: 'user_e2e', email: 'e2e@example.com', token: 'e2e-token' }));
    localStorage.setItem('libertino.age_ok', '1');
  });
  await page.route('http://localhost:3999/**', async (route) => {
    const [method, url] = [route.request().method(), new URL(route.request().url())];
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers: CORS, json: body });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.pathname.startsWith('/files/')) return route.fulfill({ status: 200, headers: CORS, contentType: 'image/png', body: PIXEL });
    if (url.pathname === '/v1/studio') return json(state.info);
    if (url.pathname === '/v1/studio/credits' && method === 'GET') return json(url.searchParams.has('before') ? { lines: state.olderLines, next: null, used: [] } : state.history);
    if (url.pathname === '/v1/studio/credits') {
      state.bought = route.request().postDataJSON();
      return json({ url: 'https://pay.example.test/1' });
    }
    if (url.pathname === '/v1/studio/upload') return state.uploadProblem ? json({ error: 'problem', message: state.uploadProblem }, 422) : json((state.creations = [creation('mine', { source: 'upload', credits: 0 }), ...state.creations])[0]);
    if (url.pathname === '/v1/social') return json(state.social);
    if (url.pathname === '/v1/social/posts') {
      const [from, to] = [url.searchParams.get('from')!, url.searchParams.get('to')!];
      return state.postsDown ? json({ error: 'problem' }, 422) : json({ posts: state.posts.filter((p) => p.at >= from && p.at < to), more: false });
    }
    if (url.pathname.startsWith('/v1/social/')) {
      state.asked.push(method === 'DELETE' ? url.pathname : route.request().postDataJSON());
      if (state.socialProblem) return json({ error: 'problem', message: state.socialProblem }, 422);
      if (method === 'DELETE') {
        state.social = { ...state.social, accounts: state.social.accounts!.filter((a) => !url.pathname.endsWith(a.id)), upcoming: state.social.upcoming.filter((p) => !url.pathname.endsWith(p.id)) };
        return route.fulfill({ status: 204, headers: CORS });
      }
      if (url.pathname.endsWith('/plan') && state.social.plan) {
        state.social = { ...state.social, plan: { ...state.social.plan, ...(route.request().postDataJSON() as { extra: number }), id: 'agency' } };
        return json({ url: null });
      }
      return json({ url: 'https://pay.example.test/1' });
    }
    if (method === 'DELETE') {
      state.creations = state.creations.filter((c) => !url.pathname.endsWith(c.id));
      return route.fulfill({ status: 204, headers: CORS });
    }
    const list: CreationList = url.searchParams.has('before') ? { creations: state.older, next: null } : { creations: state.creations, next: state.older.length ? 'more' : null };
    return json(list);
  });
  return state;
};

test('a new person sees what to do first, and pays for the amount they pick', async ({ page }) => {
  const state = await setup(page);
  await page.route('https://pay.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Payment page</h1>' }));
  await page.goto('/studio');
  await expect(page.getByText('There’s nothing here yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Add credits' }).click();
  await page.getByRole('radio', { name: '$10' }).check();
  await page.getByRole('button', { name: 'Pay with card' }).click();
  await expect(page.getByRole('heading', { name: 'Payment page' })).toBeVisible();
  expect(state.bought).toEqual({ dollars: 10, way: 'card' });
});

test('coming back from a payment shows the new credits as they land', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/studio/credits?paid=1');
  await expect(page.getByText('We’re adding your credits now.')).toBeVisible();
  await expect(page.locator('.studio-credits')).toHaveText('0 credits');
  state.info.credits = 500;
  await expect(page.getByText('Your credits are ready to use.')).toBeVisible();
  await expect(page.locator('.studio-credits')).toHaveText('500 credits');
  await expect(page).toHaveURL(/\/studio\/credits$/);
});

test('connecting shows the address and the steps for each chat', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://app.libertino.localhost:3100' });
  await setup(page);
  await page.goto('/studio/connect');
  await expect(page.getByRole('link', { name: 'Connectors in Claude' })).toBeVisible();
  await page.getByRole('tab', { name: 'ChatGPT' }).click();
  await expect(page.getByText('Business, Enterprise and Edu plans for now')).toBeVisible();
  await page.getByRole('tab', { name: 'Codex' }).click();
  await expect(page.getByText('codex mcp add libertino --url https://api.libertino.chat/mcp')).toBeVisible();
});

test('the gallery shows, follows, pages and deletes creations', async ({ page }) => {
  const state = await setup(page, { credits: 100 });
  state.creations = [creation('new', { status: 'working', url: null }), creation('bad', { status: 'failed', url: null, refunded: true, problem: 'The model couldn’t finish this one.' }), creation('done')];
  state.older = [creation('old', { source: 'editor', model: null, credits: 1 })];
  await page.goto('/studio');
  await expect(page.getByText('We’re making this now')).toBeVisible();
  await expect(page.getByText('Credits returned')).toBeVisible();
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByText('Edited picture')).toBeVisible();
  // The one being made finishes by itself, and the older ones stay on the page.
  state.creations[0] = creation('new');
  await expect(page.getByText('We’re making this now')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('.made')).toHaveCount(4);
  const first = page.locator('.made').first();
  await expect(first.getByRole('link', { name: 'Download' })).toHaveAttribute('href', /new\.png\?download$/);
  await first.getByRole('button', { name: 'Delete' }).click();
  await first.getByRole('button', { name: 'Keep it' }).click();
  await first.getByRole('button', { name: 'Delete' }).click();
  await first.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.made')).toHaveCount(3);
});

test('a file can be added, and a file that can’t be used says why', async ({ page }) => {
  const state = await setup(page, { credits: 100 });
  await page.goto('/studio');
  const add = (name: string) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByRole('button', { name: 'Add a file' })).toBeVisible();
  await add('a.png');
  await expect(page.getByText('Your picture')).toBeVisible();
  state.uploadProblem = 'That file is too big.';
  await add('b.png');
  await expect(page.getByText('That file is too big.')).toBeVisible();
});

test('signing out leads to sign-in, and the studio fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { open: false, card: false, crypto: false });
  await page.goto('/studio');
  for (const [name, words] of [['Connect', 'Connectors in Claude'], ['Social', 'coming here soon'], ['Credits', 'You’ll be able to add credits here soon.'], ['Gallery', 'There’s nothing here yet.']]) {
    await page.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name }).click();
    await expect(page.getByText(words!)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login\?to=studio$/);
  await expect(page.getByText('make pictures, videos, voices and songs')).toBeVisible();
});

const elsewhere = (page: Page) => page.route('https://pay.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Another page</h1>' }));
const onCreator = (): SocialInfo => ({
  open: true, card: true, postsUsed: 42, plan: { id: 'creator', extra: 0, periodEnd: '2027-01-27T10:00:00.000Z', renews: true, by: 'card' },
  accounts: [{ id: 'spc_1', network: 'instagram', name: 'sunnybakery' }, { id: 'spc_2', network: 'bluesky', name: 'sunny.bsky.social' }],
  upcoming: [{ id: 'post_1', status: 'scheduled', caption: 'Fresh from the oven', at: '2027-01-02T09:00:00.000Z', places: [{ account: 'sunnybakery', network: 'instagram', url: null, problem: null }] }],
});

test('a social plan can be chosen with extra accounts, and shows up after paying', async ({ page }) => {
  const state = await setup(page);
  state.social.open = true;
  await elsewhere(page);
  await page.goto('/studio/social');
  const social = page.getByRole('main');
  await expect(social.getByText('5 accounts and post up to 500 times')).toBeVisible();
  await social.getByRole('spinbutton', { name: /extra accounts/ }).fill('4');
  await expect(social.getByText('$71 a month')).toBeVisible();
  await social.getByRole('button', { name: 'Choose Agency' }).click();
  await expect(page.getByRole('heading', { name: 'Another page' })).toBeVisible();
  expect(state.asked).toEqual([{ plan: 'agency', extra: 4 }]);
  await page.goto('/studio/social?plan=1');
  await expect(page.getByText('We’re setting up your plan now.')).toBeVisible();
  state.social = { ...onCreator(), accounts: [], upcoming: [] };
  await expect(page.getByText('Your plan is ready')).toBeVisible();
  await expect(social.getByText('Nothing is connected yet.')).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/social$/);
});

test('accounts connect on the network’s own page, and Bluesky asks for an app password', async ({ page }) => {
  const state = await setup(page);
  state.social = onCreator();
  await elsewhere(page);
  await page.goto('/studio/social');
  const social = page.getByRole('main');
  state.socialProblem = 'Your plan has room for 5 accounts, and they’re all in use.';
  await social.getByRole('button', { name: 'TikTok' }).click();
  await expect(social.getByRole('alert')).toContainText('room for 5 accounts');
  state.socialProblem = null;
  await social.getByRole('button', { name: 'Bluesky', exact: true }).click();
  await social.getByLabel('Your Bluesky handle').fill('@me.bsky.social');
  await social.getByLabel('App password').fill('abcd-efgh');
  await social.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Another page' })).toBeVisible();
  expect(state.asked).toEqual([{ network: 'tiktok' }, { network: 'bluesky', bluesky: { handle: 'me.bsky.social', appPassword: 'abcd-efgh' } }]);
  await page.goto('/studio?provider=instagram&isSuccess=true&accountIds=spc_1');
  await expect(page.getByText('Your account is connected.')).toBeVisible();
  await page.goto('/studio?provider=instagram&isSuccess=false&error=denied');
  await expect(page.getByText('That account wasn’t connected.')).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/social$/);
});

test('a plan changes after its price is shown, and accounts and posts can be removed', async ({ page }) => {
  const state = await setup(page);
  state.social = onCreator();
  await page.goto('/studio/social');
  const social = page.getByRole('main');
  await expect(social.getByText('42 of 500')).toBeVisible();
  await social.getByRole('button', { name: 'Cancel post' }).click();
  await expect(social.getByText('Nothing is scheduled.')).toBeVisible();
  await social.getByRole('button', { name: 'Disconnect sunnybakery on Instagram' }).click();
  await social.getByRole('button', { name: 'Yes, disconnect' }).click();
  await expect(social.getByText('1 of 5', { exact: true })).toBeVisible();
  await social.getByRole('button', { name: 'Change to Agency' }).click();
  await expect(social.getByText('is $59 a month')).toBeVisible();
  await expect(social.getByText('charged the difference')).toBeVisible();
  await social.getByRole('button', { name: 'Change my plan' }).click();
  await expect(social.getByText('1 of 30', { exact: true })).toBeVisible();
  expect(state.asked).toEqual(['/v1/social/posts/post_1', '/v1/social/accounts/spc_1', { plan: 'agency', extra: 0 }]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the calendar shows a month of posts, and what happened to each', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 28, 10));
  const state = await setup(page);
  state.social = onCreator();
  const post = (id: string, at: Date, more: Partial<SocialPost> = {}): SocialPost => ({ id, status: 'scheduled', caption: `Words of ${id}`, at: at.toISOString(), places: [{ account: 'sunnybakery', network: 'instagram', url: null, problem: null }], ...more });
  const done = (url: string | null, problem: string | null) => [{ account: 'sunnybakery', network: 'instagram' as const, url, problem }];
  state.posts = [
    post('out', new Date(2026, 11, 3, 9), { status: 'finished', places: done('https://instagram.example/1', null) }),
    post('bad', new Date(2026, 11, 3, 12), { status: 'finished', places: done(null, 'The picture is too small.') }),
    post('post_1', new Date(2027, 0, 12, 9)), post('two', new Date(2027, 0, 12, 10)), post('three', new Date(2027, 0, 12, 11)), post('four', new Date(2027, 0, 12, 12)),
  ];
  await page.goto('/studio/social');
  await expect(page.getByRole('heading', { name: 'December 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Thursday, December 3, 2 posts' }).click();
  await expect(page.getByRole('link', { name: 'See it on Instagram' })).toHaveAttribute('href', 'https://instagram.example/1');
  await expect(page.getByText('The picture is too small.')).toBeVisible();
  await page.getByRole('button', { name: 'Month after' }).click();
  await expect(page.getByRole('heading', { name: 'January 2027' })).toBeVisible();
  const day = page.getByRole('button', { name: /^Tuesday, January 12, 4 posts/ });
  await expect(day).toContainText('1 more');
  await day.click();
  await page.getByRole('button', { name: 'Cancel post' }).first().click();
  await expect(page.getByRole('button', { name: /^Tuesday, January 12, 3 posts/ })).toBeVisible();
  expect(state.asked).toEqual(['/v1/social/posts/post_1']);
  state.postsDown = true;
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByText('We couldn’t load this month’s posts.')).toBeVisible();
  state.postsDown = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Thursday, December 3, 2 posts' })).toBeVisible();
  await expect(page.getByText('at 9 AM.”')).toContainText('December 28');
});

test('the credits page shows what was used each day and where every credit went', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 28, 10));
  const state = await setup(page, { credits: 905 });
  const at = (day: number) => new Date(2026, 11, day, 9).toISOString();
  state.history = {
    lines: [
      { id: '4', kind: 'refund', credits: 90, at: at(28), made: { kind: 'video', source: 'model', model: 'google/veo-3.1-lite' }, way: null },
      { id: '3', kind: 'spend', credits: -1235, at: at(28), made: { kind: 'video', source: 'model', model: 'google/veo-3.1-lite' }, way: null },
    ],
    next: '3', used: [{ at: at(28), credits: 7 }, { at: at(20), credits: 88 }],
  };
  state.olderLines = [{ id: '1', kind: 'purchase', credits: 1000, at: at(1), made: null, way: 'card' }];
  await page.goto('/studio/credits');
  await expect(page.getByText('Worth $9.05')).toBeVisible();
  await expect(page.locator('.stat', { hasText: 'Used today' })).toContainText('$0.07');
  await expect(page.locator('.stat', { hasText: 'Used in 30 days' })).toContainText('$0.95');
  await page.locator('.chart-bars span').nth(21).hover();
  await expect(page.getByText('88 credits on Dec 20')).toBeVisible();
  await expect(page.getByRole('row', { name: /Video, credits returned/ })).toContainText('+90');
  await expect(page.getByRole('row', { name: /veo 3.1 lite/ })).toContainText('−1,235');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByRole('row', { name: /Credits added/ })).toContainText('Paid by card');
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
});

test('someone who chose a plan on the homepage is still on Social after signing in', async ({ page }) => {
  const state = await setup(page);
  state.social.open = true;
  await page.goto('http://libertino.localhost:3100/');
  await expect(page.getByRole('link', { name: 'Choose Creator' })).toHaveAttribute('href', '/studio/social');
  await page.goto('/studio/social');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login\?to=social$/);
  await page.reload();
  await expect(page).toHaveURL(/\/studio\/social$/);
  await expect(page.getByRole('button', { name: 'Choose Creator' })).toBeVisible();
  // Only the studio's own pages can be named.
  await page.goto('/login?to=https://example.com');
  await expect(page).toHaveURL('http://app.libertino.localhost:3100/');
});

test('links to the one long page this used to be lead to the right place', async ({ page }) => {
  const state = await setup(page);
  state.social = onCreator();
  await page.goto('/studio#social');
  await expect(page.getByRole('heading', { name: 'Social', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/studio\/social$/);
  await page.goto('http://libertino.localhost:3100/studio/credits');
  await expect(page).toHaveURL('http://app.libertino.localhost:3100/studio/credits');
});

test('a plan bought in the iPhone app is looked after at Apple', async ({ page }) => {
  const state = await setup(page);
  const social = onCreator();
  state.social = { ...social, plan: { ...social.plan!, by: 'apple' } };
  await page.goto('/studio/social');
  await expect(page.getByText('Paid in the App Store')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage it at Apple' })).toHaveAttribute('href', 'https://apps.apple.com/account/subscriptions');
  await expect(page.getByRole('button', { name: 'Change to Agency' })).toHaveCount(0);
});
