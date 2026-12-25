import https from 'node:https';
import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Redis } from 'ioredis';

// The line to Tinfoil. Node's own https client is used because Tinfoil reports a streamed reply's token counts in an
// HTTP trailer, after the body, and fetch has no way to read trailers.

export type SealedRequest = { host: string; path: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal };
export type SealedReply = {
  status: number;
  contentType: string;
  nonce: string | undefined;
  body: AsyncIterable<Uint8Array>;
  // The usage report. For a stream it arrives last, so ask once the body has ended.
  usage(): string | undefined;
};
export type ProofDocument = { status: number; contentType: string; body: string };

export type SealedUpstream = {
  send(request: SealedRequest): Promise<SealedReply>;
  router(nonce: string, excluded: string[]): Promise<{ host: string | null; document: ProofDocument }>;
  attestation(host: string, nonce: string): Promise<ProofDocument>;
};

// Routers Tinfoil has named, so the API key is never sent anywhere else.
export type SealedHosts = { remember(host: string): Promise<void>; known(host: string): Promise<boolean> };
// What each person has cost today, in US dollars.
export type SealedSpend = { today(userId: string): Promise<number>; add(userId: string, usd: number): Promise<void> };

const ROUTERS_URL = 'https://atc.tinfoil.sh/router-attestation';
// The one router the browser kit falls back to when discovery fails.
const FALLBACK_HOST = 'inference.tinfoil.sh';
const METRICS = 'x-tinfoil-usage-metrics';
const PROOF_TIMEOUT_MS = 20_000;
const PROOF_MAX_BYTES = 32 * 1024 * 1024;
const FIRST_BYTE_TIMEOUT_MS = 60_000;

const one = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

export type UpstreamOptions = {
  apiKey: string;
  fetchImpl?: typeof fetch;
  // Tests point this at a local server.
  origin?: (host: string) => string;
};

export const createSealedUpstream = ({ apiKey, fetchImpl = fetch, origin = (host) => `https://${host}` }: UpstreamOptions): SealedUpstream => {
  const proof = async (url: string): Promise<{ response: Response; document: ProofDocument }> => {
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(PROOF_TIMEOUT_MS) });
    const body = await response.text();
    if (body.length > PROOF_MAX_BYTES) throw new Error('proof is too large');
    return { response, document: { status: response.status, contentType: response.headers.get('content-type') ?? 'application/json', body } };
  };

  return {
    send: ({ host, path, headers, body, signal }) =>
      new Promise((resolve, reject) => {
        const url = new URL(path, origin(host));
        const client = url.protocol === 'http:' ? http : https;
        const request = client.request(
          url,
          { method: 'POST', signal, headers: { ...headers, Authorization: `Bearer ${apiKey}`, 'Content-Length': body.byteLength, TE: 'trailers' } },
          (response: IncomingMessage) => {
            request.setTimeout(0);
            resolve({
              status: response.statusCode ?? 0,
              contentType: one(response.headers['content-type']) ?? 'application/octet-stream',
              nonce: one(response.headers['ehbp-response-nonce']),
              body: response as AsyncIterable<Uint8Array>,
              usage: () => one(response.headers[METRICS]) ?? response.trailers[METRICS],
            });
          },
        );
        request.setTimeout(FIRST_BYTE_TIMEOUT_MS, () => request.destroy(new Error('no first byte in time')));
        request.on('error', reject);
        request.end(body);
      }),

    async router(nonce, excluded) {
      const url = new URL(ROUTERS_URL);
      url.searchParams.set('nonce', nonce);
      if (excluded.length) url.searchParams.set('exclude', excluded.join(','));
      const { response, document } = await proof(url.toString());
      return { host: response.ok ? response.headers.get('tinfoil-router-host') : null, document };
    },

    attestation: async (host, nonce) => (await proof(`${origin(host)}/.well-known/tinfoil-attestation?nonce=${nonce}`)).document,
  };
};

const HOST_TTL_SECONDS = 7 * 24 * 3600;
const SPEND_TTL_SECONDS = 48 * 3600;
const MICROS = 1_000_000;

export const createSealedHosts = (redis: Redis): SealedHosts => ({
  async remember(host) {
    await redis.set(`s:h:${host}`, '1', 'EX', HOST_TTL_SECONDS);
  },
  async known(host) {
    return host === FALLBACK_HOST || (await redis.exists(`s:h:${host}`)) === 1;
  },
});

export const createSealedSpend = (redis: Redis, now: () => Date): SealedSpend => {
  const key = (userId: string) => `s:$:${userId}:${now().toISOString().slice(0, 10)}`;
  return {
    today: async (userId) => Number((await redis.get(key(userId))) ?? 0) / MICROS,
    async add(userId, usd) {
      const k = key(userId);
      await redis.incrby(k, Math.ceil(usd * MICROS));
      await redis.expire(k, SPEND_TTL_SECONDS);
    },
  };
};
