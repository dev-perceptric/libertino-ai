import { test, expect, type Page, type Route } from '@playwright/test';

// The gateway's Better Auth routes, acted out in the test. Calls carry a cookie, so CORS must name the site.
const SITE = 'http://localhost:3100';
const CORS = {
  'access-control-allow-origin': SITE,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const OK = 200;
const NO_CONTENT = 204;
const UNAUTHORIZED = 401;

type FakeUser = { id: string; name: string; email: string; emailVerified: boolean; specialty: string | null; noteStyle: string | null };

const dana = (): FakeUser => ({ id: 'u1', name: 'Dana Rivera', email: 'dana@example.com', emailVerified: true, specialty: null, noteStyle: null });

const fakeGateway = async (page: Page, start: { user: FakeUser | null }) => {
  const state = { user: start.user, calls: [] as { path: string; body: Record<string, unknown> }[] };
  const reply = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const session = () => (state.user ? { session: { id: 's1', userId: state.user.id, expiresAt: '2027-01-18T00:00:00Z' }, user: state.user } : null);

  await page.route('**/api/auth/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    const path = new URL(request.url()).pathname.replace('/api/auth', '');
    const body = request.postData() ? JSON.parse(request.postData() ?? '{}') : {};
    state.calls.push({ path, body });
    if (path === '/get-session') return reply(route, OK, session());
    if (path === '/sign-up/email') return reply(route, OK, { token: null, user: { ...dana(), emailVerified: false } });
    if (path === '/sign-in/email') {
      if (body.password !== 'the right password') return reply(route, UNAUTHORIZED, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' });
      state.user = { ...dana(), specialty: 'Pediatrics', noteStyle: 'soap' };
      return reply(route, OK, { redirect: false, token: 't', user: state.user });
    }
    if (path === '/update-user' && state.user) {
      state.user = { ...state.user, ...body };
      return reply(route, OK, { status: true });
    }
    if (path === '/sign-out') {
      state.user = null;
      return reply(route, OK, { success: true });
    }
    return reply(route, OK, {});
  });
  return state;
};

test('the homepage sends "Try for free" to sign-up and pricing buttons carry the plan', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('header a', { hasText: 'Try for free' })).toHaveAttribute('href', '/scribe/signup');
  await expect(page.locator('#plans a', { hasText: 'Try Pro for free' })).toHaveAttribute('href', '/scribe/signup?plan=pro');
  await expect(page.locator('header a', { hasText: 'Log in' }).first()).toHaveAttribute('href', '/scribe/login');
});

test('sign-up sends the details and shows the check-your-email page', async ({ page }) => {
  const gateway = await fakeGateway(page, { user: null });
  await page.goto('/scribe/signup?plan=pro');
  await expect(page.getByText('You picked Pro.')).toBeVisible();
  await page.getByLabel('Full name').fill('Dana Rivera');
  await page.getByLabel('Work email').fill('dana@example.com');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText('dana@example.com')).toBeVisible();
  const signUp = gateway.calls.find((call) => call.path === '/sign-up/email');
  expect(signUp?.body).toMatchObject({ name: 'Dana Rivera', email: 'dana@example.com', callbackURL: `${SITE}/scribe/welcome` });
});

test('a new account picks a specialty and note style, then lands on the dashboard', async ({ page }) => {
  const gateway = await fakeGateway(page, { user: dana() });
  await page.goto('/scribe');
  await expect(page).toHaveURL(`${SITE}/scribe/welcome`);
  await expect(page.getByRole('heading', { name: 'Welcome, Dana.' })).toBeVisible();
  await page.getByText('Family medicine', { exact: true }).click();
  await page.getByText('Progress note', { exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`${SITE}/scribe`);
  await expect(page.locator('dd', { hasText: 'Family medicine' })).toBeVisible();
  expect(gateway.calls.find((call) => call.path === '/update-user')?.body).toEqual({ specialty: 'Family medicine', noteStyle: 'progress' });
});

test('the dashboard sends people without a session to log in', async ({ page }) => {
  await fakeGateway(page, { user: null });
  await page.goto('/scribe');
  await expect(page).toHaveURL(`${SITE}/scribe/login`);
});

test('log-in shows a clear error for a wrong password, then lets the person in', async ({ page }) => {
  await fakeGateway(page, { user: null });
  await page.goto('/scribe/login');
  await page.getByLabel('Email').fill('dana@example.com');
  await page.getByLabel('Password').fill('a wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('.sc-error')).toHaveText("That email and password don't match.");
  await page.getByLabel('Password').fill('the right password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(`${SITE}/scribe`);
  await expect(page.locator('dd', { hasText: 'Pediatrics' })).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(`${SITE}/scribe/login`);
});

test('an expired reset link offers a new one', async ({ page }) => {
  await fakeGateway(page, { user: null });
  await page.goto('/scribe/reset?error=INVALID_TOKEN');
  await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Send a new link' })).toHaveAttribute('href', '/scribe/forgot');
});

test('a typed visit becomes a note in sections that can be copied and is saved on the device', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fakeGateway(page, { user: { ...dana(), specialty: 'Pediatrics', noteStyle: 'soap' } });
  const NOTE = '## Subjective\nSore throat x3 days.\n\n## Objective\nNot discussed.\n\n## Assessment\nLikely viral.\n\n## Plan\n- Fluids';
  const noteRequests: unknown[] = [];
  await page.route('**/scribe/usage', (route) =>
    route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ used: 2, limit: 20, resetsAt: '2027-01-01T00:00:00.000Z' }) }));
  await page.route('**/scribe/note', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    noteRequests.push(JSON.parse(route.request().postData() ?? '{}'));
    const events = [...NOTE.match(/[\s\S]{1,10}/g) ?? []].map((text) => ({ type: 'text', text }));
    events.push({ type: 'done', used: 3, limit: 20 } as never);
    const body = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
    return route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'text/event-stream' }, body });
  });

  await page.goto('/scribe/visit');
  await expect(page.getByText('Preview.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeDisabled();
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByLabel('Transcript').fill('Sore throat for three days, no fever.');
  await page.getByLabel('Your notes (optional)').fill('Temp 98.6');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();

  await expect(page.getByRole('button', { name: 'Copy note' })).toBeVisible();
  expect(noteRequests[0]).toEqual({ transcript: 'Sore throat for three days, no fever.', noteStyle: 'soap', specialty: 'Pediatrics', clinicianNotes: 'Temp 98.6' });
  await expect(page.getByLabel('Plan')).toHaveValue('- Fluids');
  await page.getByRole('button', { name: 'Copy note' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('SUBJECTIVE\nSore throat x3 days.\n\nOBJECTIVE\nNot discussed.\n\nASSESSMENT\nLikely viral.\n\nPLAN\n- Fluids');

  await page.goto('/scribe');
  await expect(page.locator('.sc-visits li')).toHaveCount(1);
  await expect(page.locator('.sc-visits li')).toContainText('Note ready');
});
