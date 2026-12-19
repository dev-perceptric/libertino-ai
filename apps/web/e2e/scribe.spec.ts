import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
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
  await expect(page.getByRole('heading', { name: 'Visits' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Specialty')).toHaveValue('Family medicine');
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
  await expect(page.getByRole('heading', { name: 'Visits' })).toBeVisible();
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
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Sore throat for three days, no fever.');
  await page.getByLabel('Your notes (optional)').fill('Temp 98.6');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();

  await expect(page.getByRole('button', { name: 'Copy note' })).toBeVisible();
  expect(noteRequests[0]).toEqual({ transcript: 'Sore throat for three days, no fever.', noteStyle: 'soap', specialty: 'Pediatrics', clinicianNotes: 'Temp 98.6' });
  await expect(page.getByLabel('Plan', { exact: true })).toHaveValue('- Fluids');
  await page.getByRole('button', { name: 'Copy note' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('SUBJECTIVE\nSore throat x3 days.\n\nOBJECTIVE\nNot discussed.\n\nASSESSMENT\nLikely viral.\n\nPLAN\n- Fluids');

  await page.goto('/scribe');
  await expect(page.locator('.sc-visits tbody tr')).toHaveCount(1);
  await expect(page.locator('.sc-visits tbody tr')).toContainText('Note ready');
});

type FakeBilling = { plan: 'free' | 'pro' | 'team'; role?: 'owner' | 'member'; seats?: number; periodEnd?: string; renews?: boolean; trialOpen: boolean; card: boolean };

// The gateway's plan, checkout and team routes, acted out in the test.
const fakeBillingApi = async (page: Page, start: { billing: FakeBilling; members?: { email: string; joined: boolean }[] }) => {
  const state = { billing: start.billing, members: start.members ?? [], posts: [] as { path: string; body: Record<string, unknown> }[] };
  const reply = (route: Route, body: unknown, status = OK) =>
    route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const team = () => ({ seats: state.billing.seats ?? 2, members: state.members });
  await page.route('**/scribe/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) return route.fallback();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    const body = request.postData() ? JSON.parse(request.postData() ?? '{}') : {};
    if (request.method() === 'POST') state.posts.push({ path: url.pathname, body });
    if (url.pathname === '/scribe/usage') return reply(route, { used: 3, limit: state.billing.plan === 'free' ? 20 : null, resetsAt: '2027-01-01T00:00:00.000Z' });
    if (url.pathname === '/scribe/billing') return reply(route, state.billing);
    if (url.pathname === '/scribe/billing/checkout') return reply(route, { url: 'https://checkout.stripe.test/c/pay' });
    if (url.pathname === '/scribe/billing/portal') return reply(route, { url: 'https://billing.stripe.test/p/session' });
    if (url.pathname === '/scribe/team') return reply(route, team());
    if (url.pathname === '/scribe/team/members') {
      state.members = [...state.members, { email: String(body.email).toLowerCase(), joined: false }];
      return reply(route, team());
    }
    if (url.pathname === '/scribe/team/members/remove') {
      state.members = state.members.filter((member) => member.email !== body.email);
      return reply(route, team());
    }
    return reply(route, {});
  });
  await page.route('https://*.stripe.test/**', (route) => route.fulfill({ status: OK, contentType: 'text/html', body: '<h1>Stripe</h1>' }));
  return state;
};

const onboarded = () => ({ ...dana(), specialty: 'Pediatrics', noteStyle: 'soap' });

test('a Free account starts a Pro free week from the dashboard', async ({ page }) => {
  await fakeGateway(page, { user: onboarded() });
  const api = await fakeBillingApi(page, { billing: { plan: 'free', trialOpen: true, card: true } });
  await page.goto('/scribe');
  await expect(page.getByText('3 of 20 notes used this month.')).toBeVisible();
  await page.getByRole('link', { name: 'Try Pro free for 7 days' }).click();
  await expect(page.getByRole('heading', { name: 'Plan' })).toBeVisible();
  await expect(page.locator('.sc-plan-table')).toContainText('$47/mo');
  await expect(page.locator('.sc-plan-table')).toContainText('Billed $564 a year');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  await expect(page.locator('.sc-plan-table')).toContainText('$59/mo');
  await page.getByRole('button', { name: 'Start 7 free days' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/c/pay');
  expect(api.posts).toEqual([{ path: '/scribe/billing/checkout', body: { plan: 'pro', period: 'month' } }]);
});

test('Team checkout sends the seat count', async ({ page }) => {
  await fakeGateway(page, { user: onboarded() });
  const api = await fakeBillingApi(page, { billing: { plan: 'free', trialOpen: false, card: true } });
  await page.goto('/scribe/plans?plan=team');
  await expect(page.getByRole('button', { name: 'Get Pro' })).toBeVisible();
  await page.getByLabel('Seats').fill('4');
  await expect(page.locator('.sc-plan-table')).toContainText('Billed $2,640 a year for 4 seats');
  await page.getByRole('button', { name: 'Get Team' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/c/pay');
  expect(api.posts[0]).toEqual({ path: '/scribe/billing/checkout', body: { plan: 'team', period: 'year', seats: 4 } });
});

test('while paid plans are closed, the plans page says so and checkout stays off', async ({ page }) => {
  await fakeGateway(page, { user: onboarded() });
  await fakeBillingApi(page, { billing: { plan: 'free', trialOpen: true, card: false } });
  await page.goto('/scribe/plans');
  await expect(page.getByText("Paid plans aren't open yet.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start 7 free days' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Get Team' })).toBeDisabled();
});

test('someone who picked Pro on the homepage goes to the plans page after onboarding', async ({ page }) => {
  await fakeGateway(page, { user: dana() });
  await fakeBillingApi(page, { billing: { plan: 'free', trialOpen: true, card: true } });
  // Sign-up keeps the plan picked on the homepage here (the sign-up test checks that part).
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('scribe.pickedPlan', 'pro');
    sessionStorage.setItem('seeded', '1');
  });
  await page.goto('/scribe/welcome');
  await page.getByText('Family medicine', { exact: true }).click();
  await page.getByText('SOAP', { exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`${SITE}/scribe/plans?plan=pro`);
  // The pick is used once: the next onboarding change goes home.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('scribe.pickedPlan'))).toBeNull();
});

test('a Team owner adds and removes people, and opens billing', async ({ page }) => {
  await fakeGateway(page, { user: onboarded() });
  const api = await fakeBillingApi(page, {
    billing: { plan: 'team', role: 'owner', seats: 3, periodEnd: '2027-12-19T00:00:00.000Z', renews: true, trialOpen: false, card: true },
    members: [{ email: 'sam@example.com', joined: true }],
  });
  await page.goto('/scribe?upgraded=team');
  await expect(page.getByText('Thanks! Your Team plan is on.')).toBeVisible();
  await expect(page.getByText('unlimited notes for 3 seats')).toBeVisible();
  await page.getByRole('link', { name: 'Team', exact: true }).click();
  await expect(page.getByText('2 of 3 seats used.')).toBeVisible();
  await page.getByLabel('Their work email').fill('Lee@Example.com');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Added Lee@Example.com. We sent them an email.')).toBeVisible();
  await expect(page.locator('.sc-members')).toContainText('lee@example.com');
  await expect(page.getByText('Every seat is taken.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Remove sam@example.com' }).click();
  await expect(page.getByText('2 of 3 seats used.')).toBeVisible();
  expect(api.posts.map((post) => post.path)).toEqual(['/scribe/team/members', '/scribe/team/members/remove']);
  await page.getByRole('button', { name: 'Change seats or billing' }).click();
  await expect(page).toHaveURL('https://billing.stripe.test/p/session');
});

test('a template made on the templates page shapes the note, and codes come back with it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fakeGateway(page, { user: onboarded() });
  const sent: Record<string, unknown>[] = [];
  const json = (route: Route, body: unknown) => route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const NOTE = '## Story\nSore throat x3 days.\n\n## Exam\nTonsils red.\n\n## Plan\n- Fluids';
  await page.route('**/scribe/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) return route.fallback();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    if (request.method() === 'POST') sent.push({ path: url.pathname, ...JSON.parse(request.postData() ?? '{}') });
    if (url.pathname === '/scribe/usage') return json(route, { used: 0, limit: null, resetsAt: '2027-01-01T00:00:00.000Z' });
    if (url.pathname === '/scribe/codes') {
      return json(route, {
        codes: [
          { code: 'J02.9', description: 'Acute pharyngitis, unspecified', why: 'sore throat, red tonsils' },
          { code: 'R50.9', description: 'Fever, unspecified' },
        ],
      });
    }
    if (url.pathname === '/scribe/codes/search') return json(route, { codes: [{ code: 'J02.0', description: 'Streptococcal pharyngitis' }] });
    if (url.pathname === '/scribe/note') {
      const done = { type: 'done', used: 1, limit: null };
      const body = `event: text\ndata: ${JSON.stringify({ type: 'text', text: NOTE })}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`;
      return route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'text/event-stream' }, body });
    }
    return json(route, {});
  });

  // Make a template from SOAP: rename it, reshape its sections and add a writing tip.
  await page.goto('/scribe');
  await page.getByRole('link', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'New template' }).click();
  await page.getByLabel('Template name').fill('Peds sick visit');
  await page.getByLabel('Section 1 name').fill('Story');
  await page.getByLabel('How to write section 1').fill('Short bullets.');
  await page.getByLabel('Section 2 name').fill('Exam');
  await page.getByRole('button', { name: 'Remove section 3' }).click();
  await page.getByRole('button', { name: 'Save template' }).click();
  await expect(page.getByText('Saved "Peds sick visit".')).toBeVisible();
  await expect(page.locator('.sc-template-list tbody tr')).toContainText('StoryExamPlan');

  // Use it on a typed visit.
  await page.goto('/scribe/visit');
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Sore throat for three days.');
  await page.getByLabel('Note format').selectOption({ label: 'Peds sick visit' });
  await page.getByRole('button', { name: 'Write note', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Peds sick visit' })).toBeVisible();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent[0]).toMatchObject({
    path: '/scribe/note',
    noteStyle: 'soap',
    template: { name: 'Peds sick visit', sections: [{ title: 'Story', hint: 'Short bullets.' }, { title: 'Exam', hint: '' }, { title: 'Plan', hint: '' }] },
  });

  // Codes are suggested from the finished note.
  await page.getByRole('tab', { name: 'Codes' }).click();
  await expect(page.locator('.sc-code-list')).toContainText('J02.9');
  expect(sent[1]).toMatchObject({ path: '/scribe/codes', specialty: 'Pediatrics' });
  expect(String(sent[1].note)).toContain('STORY\nSore throat x3 days.');
  await page.getByRole('button', { name: 'Remove R50.9' }).click();
  await page.getByLabel('Find a code').fill('strep');
  await page.getByLabel('Find a code').press('Enter');
  await page.getByRole('button', { name: 'J02.0 Streptococcal pharyngitis' }).click();
  await page.getByRole('button', { name: 'Copy codes' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('J02.9 Acute pharyngitis, unspecified\nJ02.0 Streptococcal pharyngitis');

  // The template choice and the codes stay with the visit.
  await page.reload();
  await page.getByRole('tab', { name: 'Codes' }).click();
  await expect(page.locator('.sc-code-list')).toContainText('J02.0');
  await expect(page.locator('.sc-code-list')).not.toContainText('R50.9');
  await expect(page.getByLabel('Note format')).toHaveValue(/^template:/);
});

// A small fillable PDF, made the way clinic forms are: a few named boxes.
const makeFormPdf = async (path: string) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  form.createTextField('Patient name').addToPage(page, { x: 50, y: 700 });
  form.createTextField('Diagnosis').addToPage(page, { x: 50, y: 650 });
  form.createCheckBox('Return to work').addToPage(page, { x: 50, y: 600 });
  const visitType = form.createDropdown('Visit type');
  visitType.addOptions(['In person', 'Telehealth']);
  visitType.addToPage(page, { x: 50, y: 550 });
  await writeFile(path, await doc.save());
};

test('letters and a PDF form are made from the finished note and kept with the visit', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fakeGateway(page, { user: onboarded() });
  const sent: Record<string, unknown>[] = [];
  const json = (route: Route, body: unknown) => route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stream = (route: Route, events: unknown[]) =>
    route.fulfill({
      status: OK,
      headers: { ...CORS, 'content-type': 'text/event-stream' },
      body: events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
    });
  const LETTER = 'December 19, 2026\n\nTo whom it may concern,\n\n[Patient name] was seen today and may return to work on Monday.\n\nSam Rivera';
  await page.route('**/scribe/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) return route.fallback();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    if (request.method() === 'POST') sent.push({ path: url.pathname, ...JSON.parse(request.postData() ?? '{}') });
    if (url.pathname === '/scribe/usage') return json(route, { used: 0, limit: null, resetsAt: '2027-01-01T00:00:00.000Z' });
    if (url.pathname === '/scribe/codes') return json(route, { codes: [] });
    if (url.pathname === '/scribe/note') return stream(route, [{ type: 'text', text: '## Assessment\nViral pharyngitis.\n\n## Plan\nRest, back to work Monday.' }, { type: 'done', used: 1, limit: null }]);
    if (url.pathname === '/scribe/document') return stream(route, [{ type: 'text', text: LETTER.slice(0, 20) }, { type: 'text', text: LETTER.slice(20) }, { type: 'done' }]);
    if (url.pathname === '/scribe/form-fill') return json(route, { values: { Diagnosis: 'Viral pharyngitis', 'Return to work': true, 'Visit type': 'In person' } });
    return json(route, {});
  });

  await page.goto('/scribe/visit');
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Sore throat. Back to work Monday.');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();
  await page.getByRole('tab', { name: 'Letters' }).click();
  await expect(page.getByRole('heading', { name: 'New letter' })).toBeVisible();

  // A work note.
  await page.getByLabel('Anything to add (optional)').fill('Off through Friday.');
  await page.getByRole('button', { name: 'Write work note' }).click();
  await expect(page.locator('#doc-body')).toHaveValue(LETTER);
  const letterRequest = sent.find((item) => item.path === '/scribe/document');
  expect(letterRequest).toMatchObject({ kind: 'work_note', specialty: 'Pediatrics', instructions: 'Off through Friday.' });
  expect(String(letterRequest?.note)).toContain('ASSESSMENT\nViral pharyngitis.');
  expect(letterRequest).not.toHaveProperty('language');
  await page.getByRole('button', { name: 'Copy letter' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LETTER);
  await page.locator('#doc-body').fill(LETTER.replace('[Patient name]', 'The patient'));
  await page.locator('#doc-body').blur();

  // Patient instructions offer a language.
  await page.getByLabel('Letter', { exact: true }).selectOption({ label: 'Patient instructions' });
  await page.getByLabel('Language').selectOption('Spanish');
  await page.getByRole('button', { name: 'Write patient instructions' }).click();
  await expect(page.locator('.sc-doc-list li')).toHaveCount(2);
  expect(sent.filter((item) => item.path === '/scribe/document').at(-1)).toMatchObject({ kind: 'instructions', language: 'Spanish' });

  // A fillable PDF: only field names go out, and the download has the answers in it.
  const pdfPath = info.outputPath('intake.pdf');
  await makeFormPdf(pdfPath);
  await page.getByRole('tab', { name: 'PDF forms' }).click();
  await page.locator('.sc-pdf input[type=file]').setInputFiles(pdfPath);
  await expect(page.getByText('4 fields')).toBeVisible();
  await page.getByRole('button', { name: 'Fill from this visit' }).click();
  await expect(page.getByLabel('Diagnosis')).toHaveValue('Viral pharyngitis');
  const formRequest = sent.find((item) => item.path === '/scribe/form-fill');
  expect(formRequest?.fields).toEqual([
    { name: 'Patient name', type: 'text' },
    { name: 'Diagnosis', type: 'text' },
    { name: 'Return to work', type: 'checkbox' },
    { name: 'Visit type', type: 'choice', options: ['In person', 'Telehealth'] },
  ]);
  await page.getByLabel('Patient name').fill('Jamie Doe');
  await page.getByRole('button', { name: 'Make the filled PDF' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download intake-filled.pdf' }).click()]);
  const filled = (await PDFDocument.load(await readFile(await download.path()))).getForm();
  expect(filled.getTextField('Patient name').getText()).toBe('Jamie Doe');
  expect(filled.getTextField('Diagnosis').getText()).toBe('Viral pharyngitis');
  expect(filled.getCheckBox('Return to work').isChecked()).toBe(true);
  expect(filled.getDropdown('Visit type').getSelected()).toEqual(['In person']);

  // The letters stay with the visit, with the edit.
  await page.reload();
  await page.getByRole('tab', { name: 'Letters' }).click();
  await expect(page.locator('.sc-doc-list li')).toHaveCount(2);
  await page.locator('.sc-doc-pick', { hasText: 'Work note' }).click();
  await expect(page.locator('#doc-body')).toHaveValue(LETTER.replace('[Patient name]', 'The patient'));
});

test('notes copy in the EHR format from Settings, one section at a time, and export as PDF, text and a backup', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fakeGateway(page, { user: onboarded() });
  const json = (route: Route, body: unknown) => route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const NOTE = '## Subjective\nSore throat \u2014 3 days.\n\n## Plan\n\u2022 Fluids\n\u2022 Rest';
  await page.route('**/scribe/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) return route.fallback();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    if (url.pathname === '/scribe/usage') return json(route, { used: 0, limit: null, resetsAt: '2027-01-01T00:00:00.000Z' });
    if (url.pathname === '/scribe/codes') return json(route, { codes: [{ code: 'J02.9', description: 'Acute pharyngitis, unspecified' }] });
    if (url.pathname === '/scribe/note') {
      const body = `event: text\ndata: ${JSON.stringify({ type: 'text', text: NOTE })}\n\nevent: done\ndata: ${JSON.stringify({ type: 'done', used: 1, limit: null })}\n\n`;
      return route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'text/event-stream' }, body });
    }
    return json(route, {});
  });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

  // Pick athenahealth and add codes after the note; the preview follows.
  await page.goto('/scribe/settings');
  await page.getByLabel('Your EHR').selectOption({ label: 'athenahealth' });
  await page.getByLabel('Add ICD-10 codes after the note').check();
  await expect(page.getByLabel('Preview')).toContainText('Subjective:\n4-year-old with a sore throat for 3 days - worse at night.');
  await expect(page.getByLabel('Preview')).toContainText('Diagnoses (ICD-10):\nJ02.9 Acute pharyngitis, unspecified');

  // Write a note, then copy it the athenahealth way.
  await page.goto('/scribe/visit');
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Sore throat for three days.');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Codes 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy note' }).click();
  expect(await clipboard()).toBe('Subjective:\nSore throat - 3 days.\n\nPlan:\n- Fluids\n- Rest\n\nDiagnoses (ICD-10):\nJ02.9 Acute pharyngitis, unspecified');

  // One section at a time, for EHRs with a box per section.
  await page.getByRole('button', { name: 'Copy one section at a time' }).click();
  await expect(page.getByText('Section 1 of 2: Subjective.')).toBeVisible();
  await page.getByRole('button', { name: 'Copy section' }).click();
  expect(await clipboard()).toBe('Sore throat - 3 days.');
  await expect(page.getByText('Section 2 of 2: Plan.')).toBeVisible();
  await page.getByRole('button', { name: 'Copy section' }).click();
  expect(await clipboard()).toBe('- Fluids\n- Rest');
  await expect(page.getByText('All 2 sections copied.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'Copy with formatting' }).click();
  // Headless Chrome can't read back a formatted copy; its contents are checked in the unit tests.
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();

  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).click()]);
  expect(pdf.suggestedFilename()).toMatch(/^visit-at-.*\.pdf$/);
  expect((await PDFDocument.load(await readFile(await pdf.path()))).getPageCount()).toBe(1);

  // Several visits at once from the list.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Visits' }).click();
  await page.getByRole('checkbox', { name: 'Pick every visit with a note' }).check();
  await expect(page.getByText('1 picked')).toBeVisible();
  const [text] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download text file' }).click()]);
  const exported = await readFile(await text.path(), 'utf8');
  expect(exported).toContain('SOAP note, written for Dana Rivera');
  expect(exported).toContain('Plan:\n- Fluids\n- Rest');

  // A backup brings a deleted visit back.
  await page.getByRole('link', { name: 'Settings' }).click();
  const [backup] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download a backup' }).click()]);
  const backupPath = await backup.path();
  expect(JSON.parse(await readFile(backupPath, 'utf8')).visits).toHaveLength(1);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Visits' }).click();
  await page.locator('.sc-visits tbody tr a').click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete visit' }).click();
  await expect(page.getByText('Record your first visit')).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('input[type=file][accept*=json]').setInputFiles(backupPath);
  await expect(page.getByText('Restored 1 visit.')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Visits' }).click();
  await expect(page.locator('.sc-visits tbody tr')).toHaveCount(1);
});

test('notes follow saved preferences, can be edited with AI, learn from edits, and get a visit level and a pre-visit summary', async ({ page }) => {
  await fakeGateway(page, { user: onboarded() });
  const json = (route: Route, body: unknown) => route.fulfill({ status: OK, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stream = (route: Route, text: string, done: Record<string, unknown> = { type: 'done' }) =>
    route.fulfill({
      status: OK,
      headers: { ...CORS, 'content-type': 'text/event-stream' },
      body: `event: text\ndata: ${JSON.stringify({ type: 'text', text })}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`,
    });
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const NOTE = '## Subjective\nSore throat x3 days.\n\n## Plan\n- Fluids';
  await page.route('**/scribe/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE) return route.fallback();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: NO_CONTENT, headers: CORS });
    const body = request.postData() ? JSON.parse(request.postData() ?? '{}') : {};
    if (request.method() === 'POST') posts.push({ path: url.pathname, body });
    if (url.pathname === '/scribe/usage') return json(route, { used: 0, limit: null, resetsAt: '2027-01-01T00:00:00.000Z' });
    if (url.pathname === '/scribe/codes') return json(route, { codes: [] });
    if (url.pathname === '/scribe/em') {
      const code = body.patient === 'new' ? '99203' : '99213';
      const description = body.patient === 'new' ? 'New patient, low complexity' : 'Established patient, low complexity';
      return json(route, { em: { code, description, why: 'One acute illness, over-the-counter care.' } });
    }
    if (url.pathname === '/scribe/note') return stream(route, NOTE, { type: 'done', used: 1, limit: null });
    if (url.pathname === '/scribe/edit') return stream(route, '## Subjective\nSore throat x3 days.\n\n## Plan\n1. Fluids');
    if (url.pathname === '/scribe/learn') return json(route, { preferences: ['Spell out abbreviations.'] });
    if (url.pathname === '/scribe/previsit') return stream(route, 'Last visit\n- Dec 2026: sore throat, fluids.');
    return json(route, {});
  });
  const posted = (path: string) => posts.filter((post) => post.path === path);

  // A standing preference from Settings rides along with every note.
  await page.goto('/scribe/settings');
  await page.getByLabel('New preference').fill('Keep the subjective to two lines');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('list', { name: 'Your note preferences' })).toContainText('Keep the subjective to two lines');

  // A new patient's first visit.
  await page.goto('/scribe/visit');
  await page.getByLabel('Patient (optional)').fill('JD 1042');
  await expect(page.getByText(/earlier visit/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Sore throat for three days.');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toHaveValue('- Fluids');
  expect(posted('/scribe/note')[0].body.preferences).toEqual(['Keep the subjective to two lines']);
  expect(posted('/scribe/note')[0].body.background).toBeUndefined();

  // The visit level is picked for a new patient.
  await page.getByRole('tab', { name: 'Codes' }).click();
  await expect(page.locator('.sc-em')).toContainText('99203');
  await expect(page.locator('.sc-em')).toContainText('New patient, low complexity');
  expect(posted('/scribe/em')[0].body.patient).toBe('new');
  await page.getByRole('radio', { name: 'Established' }).click();
  await expect(page.locator('.sc-em')).toContainText('99213');

  // Edit with AI, kept for every note, and undone.
  await page.getByRole('tab', { name: 'Note' }).click();
  await page.getByLabel('Change to make').fill('Make the plan a numbered list');
  await page.getByLabel('Do this for every note').check();
  await page.getByRole('button', { name: 'Edit note' }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toHaveValue('1. Fluids');
  expect(posted('/scribe/edit')[0].body).toMatchObject({ sections: ['Subjective', 'Plan'], request: 'Make the plan a numbered list' });
  await page.getByRole('button', { name: 'Undo the last edit' }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toHaveValue('- Fluids');

  // A hand edit, then learning from it.
  await page.getByLabel('Subjective', { exact: true }).fill('Sore throat for 3 days.');
  await page.getByRole('button', { name: 'Learn from my edits' }).click();
  await page.getByRole('button', { name: 'Keep: Spell out abbreviations.' }).click();
  await expect(page.locator('.sc-learn')).toContainText('Saved');
  expect(posted('/scribe/learn')[0].body).toMatchObject({ before: expect.stringContaining('x3 days'), after: expect.stringContaining('for 3 days') });

  // The same patient comes back: their earlier note is summed up first and sent along as background.
  await page.goto('/scribe/visit');
  await page.getByLabel('Patient (optional)').fill('jd 1042');
  await expect(page.getByText(/^1 earlier visit, last on/)).toBeVisible();
  await page.getByRole('button', { name: 'Prepare a pre-visit summary' }).click();
  await expect(page.getByLabel('Before the visit')).toHaveValue('Last visit\n- Dec 2026: sore throat, fluids.');
  expect(String((posted('/scribe/previsit')[0].body.notes as { note: string }[])[0].note)).toContain('Sore throat for 3 days.');
  await page.getByRole('button', { name: 'Type or paste the visit instead' }).click();
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Back for a check.');
  await page.getByRole('button', { name: 'Write note', exact: true }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toHaveValue('- Fluids');
  const second = posted('/scribe/note')[1].body;
  expect(second.background).toBe('Last visit\n- Dec 2026: sore throat, fluids.');
  expect(second.preferences).toEqual(['Keep the subjective to two lines', 'Make the plan a numbered list', 'Spell out abbreviations.']);
  await page.getByRole('tab', { name: 'Codes' }).click();
  await expect(page.locator('.sc-em')).toContainText('99213');

  // Both visits show the patient on the list.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Visits' }).click();
  await expect(page.locator('.sc-visits').getByRole('cell', { name: 'jd 1042', exact: true })).toHaveCount(1);
  await expect(page.locator('.sc-visits').getByRole('cell', { name: 'JD 1042', exact: true })).toHaveCount(1);
});
