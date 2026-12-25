import { it, expect, vi, beforeEach } from 'vitest';
import type { HotlineLine } from '@libertino/contracts';
import type { UiMessage } from './chatSession';

const signOut = vi.fn(async () => {});
const assign = vi.fn();
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
  vi.stubGlobal('location', { assign, origin: 'https://app.test' });
  signOut.mockClear();
  assign.mockClear();
});

const { createPicture, settlePicture, PICTURE_COPY } = await import('./pictures');

const JOB = { prompt: 'a lighthouse at dusk', model: 'flux-schnell', size: 'square' } as const;
const PNG = 'data:image/png;base64,iVBOR';
const RESET = '2026-12-18T00:00:00.000Z';
const LEFT = 14;
const OK = 200;
const UNAUTHORIZED = 401;
const UNPROCESSABLE = 422;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const lines: HotlineLine[] = [{ name: '988 Lifeline', phone: '988' }];

const answer = (status: number, body: unknown) =>
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

const run = async (status: number, body: unknown) => {
  const fetchMock = answer(status, body);
  vi.stubGlobal('fetch', fetchMock);
  return { result: await createPicture(JOB, 'tok-1', signOut), fetchMock };
};

const reply: UiMessage = { id: 'r', role: 'assistant', content: '', status: 'streaming', kind: 'picture' };

it('asks the gateway for a picture with the login token and returns it', async () => {
  const { result, fetchMock } = await run(OK, { image: PNG, remainingToday: LEFT });
  expect(result).toEqual({ kind: 'made', image: PNG, remainingToday: LEFT });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.test/v1/images');
  expect(init.headers).toMatchObject({ Authorization: 'Bearer tok-1', 'Content-Type': 'application/json' });
  expect(JSON.parse(String(init.body))).toEqual(JOB);
});

it('a blocked prompt and a self-harm prompt come back as their own results', async () => {
  expect((await run(UNPROCESSABLE, { error: 'blocked', reason: 'policy' })).result).toEqual({ kind: 'blocked' });
  expect((await run(UNPROCESSABLE, { error: 'blocked', reason: 'self_harm', country: 'US', lines })).result).toEqual({ kind: 'crisis', lines });
});

it('limits and failures come back as codes', async () => {
  expect((await run(TOO_MANY, { error: 'quota_exceeded', resetAt: RESET })).result).toEqual({ kind: 'failed', code: 'quota_exceeded', resetAt: RESET });
  expect((await run(BAD_GATEWAY, 'bad gateway')).result).toEqual({ kind: 'failed', code: 'provider_failed' });
  expect((await run(UNPROCESSABLE, { error: 'invalid_request' })).result).toEqual({ kind: 'failed', code: 'invalid_request' });
});

it('a refused login signs out and goes to /login', async () => {
  const { result } = await run(UNAUTHORIZED, { error: 'unauthorized' });
  expect(result).toEqual({ kind: 'failed', code: 'unauthorized' });
  expect(signOut).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith('/login');
});

it('a made picture is shown and saved with what made it', () => {
  const out = settlePicture(reply, { kind: 'made', image: PNG, remainingToday: LEFT }, JOB);
  expect(out).toMatchObject({ show: true, save: true, restoreDraft: false, notice: null });
  expect(out.reply).toMatchObject({ status: 'done', kind: 'picture', made: { url: PNG, ...JOB } });
});

it('a blocked prompt stays on screen as removed, with the picture reason', () => {
  const out = settlePicture(reply, { kind: 'blocked' }, JOB);
  expect(out).toMatchObject({ show: true, save: true, restoreDraft: false });
  expect(out.reply).toMatchObject({ status: 'removed', abortReason: 'policy', kind: 'picture' });
});

it('a self-harm prompt shows the hotlines and is not saved', () => {
  const out = settlePicture(reply, { kind: 'crisis', lines }, JOB);
  expect(out).toMatchObject({ show: true, save: false, restoreDraft: false });
  expect(out.reply).toMatchObject({ crisis: lines, local: true, status: 'done' });
});

it('out of pictures: the prompt goes back to the box and the banner says pictures', () => {
  const out = settlePicture(reply, { kind: 'failed', code: 'quota_exceeded', resetAt: RESET }, JOB);
  expect(out).toMatchObject({ show: false, restoreDraft: true, notice: null, limited: { code: 'quota_exceeded', resetAt: RESET, what: 'pictures' } });
});

it('other failures put the prompt back with a picture message', () => {
  const out = settlePicture(reply, { kind: 'failed', code: 'provider_failed' }, JOB);
  expect(out).toMatchObject({ show: false, restoreDraft: true, notice: PICTURE_COPY.provider_failed });
  expect(settlePicture(reply, { kind: 'failed', code: 'plan_required' }, JOB).notice).toBe(PICTURE_COPY.plan_required);
});
