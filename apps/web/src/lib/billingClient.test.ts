import { it, expect, vi, beforeEach } from 'vitest';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
});

const { getBilling, openPayment, PAYMENT_FAILED, formatDay } = await import('./billingClient');

const mockFetch = (response: Response | Error) => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const HTTP = { ok: 200, unauthorized: 401, badGateway: 502 } as const;
const json = (data: unknown, status: number = HTTP.ok) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

it('reads the plan with the login token', async () => {
  const fetchMock = mockFetch(json({ plan: 'pro', source: 'stripe', periodEnd: '2027-01-16T00:00:00.000Z', renews: true, card: true, crypto: false }));
  const info = await getBilling('tok-1');
  expect(info).toEqual({ plan: 'pro', source: 'stripe', periodEnd: '2027-01-16T00:00:00.000Z', renews: true, card: true, crypto: false });
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe('https://api.test/v1/billing/status');
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok-1');
});

it('gives null when the plan cannot be read', async () => {
  mockFetch(json({ error: 'unauthorized' }, HTTP.unauthorized));
  expect(await getBilling('tok-1')).toBeNull();
  mockFetch(new TypeError('offline'));
  expect(await getBilling('tok-1')).toBeNull();
});

it('asks the gateway for a card checkout and returns its page', async () => {
  const fetchMock = mockFetch(json({ url: 'https://checkout.stripe.com/c/abc' }));
  expect(await openPayment('card', 'year', 'tok-1')).toBe('https://checkout.stripe.com/c/abc');
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe('https://api.test/v1/billing/checkout');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({ period: 'year' });
});

it('uses the crypto and portal routes', async () => {
  const fetchMock = mockFetch(json({ url: 'https://nowpayments.io/payment/?iid=1' }));
  await openPayment('crypto', 'month', 'tok-1');
  expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.test/v1/billing/crypto');
  const portal = mockFetch(json({ url: 'https://billing.stripe.com/p/session/x' }));
  await openPayment('manage', 'month', 'tok-1');
  expect(portal.mock.calls[0]?.[0]).toBe('https://api.test/v1/billing/portal');
});

it('throws a plain message when payment cannot start', async () => {
  mockFetch(json({ error: 'provider_failed' }, HTTP.badGateway));
  await expect(openPayment('card', 'month', 'tok-1')).rejects.toThrow(PAYMENT_FAILED);
  mockFetch(json({}));
  await expect(openPayment('card', 'month', 'tok-1')).rejects.toThrow(PAYMENT_FAILED);
});

it('formats a day for people', () => {
  expect(formatDay('2027-01-16T12:00:00.000Z')).toBe('January 16, 2027');
});
