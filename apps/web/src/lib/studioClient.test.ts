import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
});

const { buyCredits, getCreations, getStudio, REMOVE_FAILED, removeCreation, uploadFile, UPLOAD_FAILED } = await import('./studioClient');
const { PAYMENT_FAILED } = await import('./billingClient');

const answer = (response: () => Response) => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const broken = () => { throw new TypeError('offline'); };
const FAILED = { status: 500 };

it('reads the balance and the gallery with the login token', async () => {
  const fetchMock = answer(() => Response.json({ creations: [], next: null }));
  await getCreations('t', 'a b');
  expect(fetchMock.mock.calls[0]![0]).toBe('https://api.test/v1/studio/creations?before=a%20b');
  expect(new Headers(fetchMock.mock.calls[0]![1].headers).get('authorization')).toBe('Bearer t');
  answer(broken);
  expect(await getStudio('t')).toBeNull();
  expect(await removeCreation('x', 't')).toBe(REMOVE_FAILED);
  answer(() => Response.json({ message: 'A scheduled post still needs this one.' }, { status: 422 }));
  expect(await removeCreation('x', 't')).toBe('A scheduled post still needs this one.');
  answer(() => new Response(null, { status: 204 }));
  expect(await removeCreation('x', 't')).toBeNull();
});

it('opens the payment page for the chosen amount', async () => {
  const fetchMock = answer(() => Response.json({ url: 'https://pay.test' }));
  expect(await buyCredits(10, 'card', 't')).toBe('https://pay.test');
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({ dollars: 10, way: 'card' });
  answer(() => new Response('', FAILED));
  await expect(buyCredits(10, 'card', 't')).rejects.toThrow(PAYMENT_FAILED);
});

it('says why a file could not be added', async () => {
  answer(() => Response.json({ error: 'problem', message: 'That file is too big.' }, { status: 422 }));
  await expect(uploadFile(new Blob(['x']), 't')).rejects.toThrow('That file is too big.');
  answer(broken);
  await expect(uploadFile(new Blob(['x']), 't')).rejects.toThrow(UPLOAD_FAILED);
});
