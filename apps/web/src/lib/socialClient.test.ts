import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
});

const { cancelPost, choosePlan, connectAccount, disconnectAccount, PLAN_FAILED, SOCIAL_FAILED } = await import('./socialClient');
const { PAYMENT_FAILED } = await import('./billingClient');

const answer = (response: () => Response) => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

it('leads to a payment page for a new plan, and nowhere when a plan changes', async () => {
  const fetchMock = answer(() => Response.json({ url: 'https://pay.test' }));
  expect(await choosePlan({ plan: 'agency', extra: 2 }, false, 't')).toBe('https://pay.test');
  expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({ plan: 'agency', extra: 2 });
  answer(() => Response.json({ url: null }));
  expect(await choosePlan({ plan: 'creator', extra: 0 }, true, 't')).toBeNull();
  answer(() => new Response('', { status: 502 }));
  await expect(choosePlan({ plan: 'creator', extra: 0 }, true, 't')).rejects.toThrow(PLAN_FAILED);
  await expect(choosePlan({ plan: 'creator', extra: 0 }, false, 't')).rejects.toThrow(PAYMENT_FAILED);
});

it('shows the server’s own words when an account can’t be connected or removed', async () => {
  answer(() => Response.json({ message: 'Your plan has room for 5 accounts.' }, { status: 422 }));
  await expect(connectAccount({ network: 'x' }, 't')).rejects.toThrow('room for 5');
  await expect(disconnectAccount('spc/1', 't')).rejects.toThrow('room for 5');
  answer(() => { throw new TypeError('offline'); });
  await expect(cancelPost('1', 't')).rejects.toThrow(SOCIAL_FAILED);
});
