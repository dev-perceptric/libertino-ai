import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PLAN_LIMITS, SEALED_CHECK_MODEL, SEALED_SPEND_PER_DAY, SEALED_VOICE_MODEL } from '@libertino/contracts';
import { parseMetrics } from './sealed.js';
import { createCheckQuota } from './quota.js';
import { createSealedHosts, createSealedSpend, createSealedUpstream, type SealedReply, type SealedRequest } from './sealedUpstream.js';
import { connectTestRedis } from '../test/valkey.js';
import { TEST_TOKEN, TEST_USER_ID, collect, fakePlans, fakeQuota, fakeUsage, makeTestApp } from '../test/fakes.js';

const HOST = 'router.tinfoil.sh';
const NONCE = 'ab'.repeat(32);
const SEALED_BYTES = new Uint8Array([0, 255, 7, 130]);

async function* chunks(parts: Uint8Array[]) {
  for (const part of parts) yield part;
}

const fakeSealed = (opts: { status?: number; usage?: string; fail?: boolean; spent?: number } = {}) => {
  const sent: SealedRequest[] = [];
  const spends: number[] = [];
  const hosts = new Set<string>();
  return {
    sent,
    spends,
    hosts: { remember: async (h: string) => void hosts.add(h), known: async (h: string) => h === 'inference.tinfoil.sh' || hosts.has(h) },
    spend: { today: async () => opts.spent ?? 0, add: async (_u: string, usd: number) => void spends.push(usd) },
    upstream: {
      async send(request: SealedRequest): Promise<SealedReply> {
        sent.push(request);
        if (opts.fail) throw new Error('down');
        return { status: opts.status ?? 200, contentType: 'text/event-stream', nonce: 'n0', body: chunks([SEALED_BYTES, SEALED_BYTES]), usage: () => opts.usage };
      },
      router: async () => ({ host: HOST, document: { status: 200, contentType: 'application/json', body: '{"proof":1}' } }),
      attestation: async (host: string) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ host }) }),
    },
  };
};

const headers = (over: Record<string, string | undefined> = {}): Record<string, string> =>
  Object.fromEntries(
    Object.entries({
      Authorization: `Bearer ${TEST_TOKEN}`,
      'Content-Type': 'application/json',
      'Ehbp-Encapsulated-Key': 'k1',
      'X-Tinfoil-Model': 'gemma4-31b',
      'X-Tinfoil-Enclave-Url': `https://${HOST}`,
      ...over,
    }).filter((e): e is [string, string] => e[1] !== undefined),
  );

const setup = async (opts: Parameters<typeof fakeSealed>[0] = {}, over: Parameters<typeof makeTestApp>[0] = {}) => {
  const sealed = fakeSealed(opts);
  const quota = fakeQuota();
  const checkQuota = fakeQuota();
  const usage = fakeUsage();
  const app = makeTestApp({ sealed, quota, checkQuota, usage, ...over });
  await app.request(`/sealed/router-attestation?nonce=${NONCE}`);
  const post = (h = headers(), path = '/sealed/v1/chat/completions') => app.request(path, { method: 'POST', headers: h, body: SEALED_BYTES });
  return { app, sealed, quota, checkQuota, usage, post };
};

describe('sealed chat relay', () => {
  it('passes the sealed bytes on untouched, with the limits the enclave enforces', async () => {
    const { post, sealed, usage } = await setup({ usage: 'prompt=1000,completion=500,total=1500,model=m,cost_usd=0.002' });
    const res = await post();
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([...SEALED_BYTES, ...SEALED_BYTES]));
    expect(res.headers.get('ehbp-response-nonce')).toBe('n0');
    expect(res.headers.get('x-libertino-remaining')).toBe('24');
    const [request] = sealed.sent;
    expect(request.host).toBe(HOST);
    expect(request.path).toBe('/v1/chat/completions');
    expect(request.body).toEqual(SEALED_BYTES);
    expect(request.headers).toEqual({
      'Content-Type': 'application/json',
      'Ehbp-Encapsulated-Key': 'k1',
      'X-Tinfoil-Model': 'gemma4-31b',
      'X-Tinfoil-Request-Usage-Metrics': 'true',
      'X-Tinfoil-Max-Output-Tokens': String(PLAN_LIMITS.free.maxOutputTokens),
      'X-Tinfoil-Completion-Count': '1',
    });
    expect(usage.records).toEqual([{ userId: TEST_USER_ID, day: '2026-12-16', delta: { messages: 1, inputTokens: 1000, outputTokens: 500 } }]);
    expect(sealed.spends).toEqual([0.002]);
  });

  it('never forwards a body that is not sealed', async () => {
    const { post, sealed } = await setup();
    expect((await post(headers({ 'Ehbp-Encapsulated-Key': undefined }))).status).toBe(400);
    expect(sealed.sent).toHaveLength(0);
  });

  it('needs a login', async () => {
    const { post, sealed } = await setup();
    expect((await post(headers({ Authorization: undefined }))).status).toBe(401);
    expect(sealed.sent).toHaveLength(0);
  });

  it.each([
    'https://evil.example', 'http://router.tinfoil.sh', 'https://router.tinfoil.sh:8443', 'https://a@router.tinfoil.sh',
    'https://router.tinfoil.sh/x', 'https://other.tinfoil.sh', 'nonsense', '',
  ])('sends the API key only to routers Tinfoil named: refuses %s', async (url) => {
    const { post, sealed, quota } = await setup();
    expect((await post(headers({ 'X-Tinfoil-Enclave-Url': url }))).status).toBeGreaterThanOrEqual(400);
    expect(sealed.sent).toHaveLength(0);
    expect(quota.state.consumed).toBe(0);
  });

  it('keeps Pro models for Pro', async () => {
    const free = await setup();
    expect((await free.post(headers({ 'X-Tinfoil-Model': 'kimi-k3-1-pro' }))).status).toBe(403);
    const pro = await setup({}, { plans: fakePlans('pro') });
    expect((await pro.post(headers({ 'X-Tinfoil-Model': 'kimi-k3-1-pro' }))).status).toBe(200);
    expect(pro.sealed.sent[0].headers['X-Tinfoil-Max-Output-Tokens']).toBe(String(PLAN_LIMITS.pro.maxOutputTokens));
  });

  it('refuses models Libertino does not offer', async () => {
    const { post } = await setup({}, { plans: fakePlans('pro') });
    expect((await post(headers({ 'X-Tinfoil-Model': 'gpt-oss-safeguard-120b' }))).status).toBe(403);
    expect((await post(headers({ 'X-Tinfoil-Model': 'llama3-3-70b' }))).status).toBe(403);
  });

  it('counts safety checks apart from messages, with a short answer', async () => {
    const { post, sealed, quota, checkQuota, usage } = await setup({ usage: 'prompt=10,completion=2' });
    const res = await post(headers({ 'X-Tinfoil-Model': SEALED_CHECK_MODEL, 'X-Libertino-Check': '1' }));
    await res.arrayBuffer();
    expect(res.status).toBe(200);
    expect(sealed.sent[0].headers['X-Tinfoil-Max-Output-Tokens']).toBe('1024');
    expect([quota.state.consumed, checkQuota.state.consumed]).toEqual([0, 1]);
    expect(usage.records[0].delta.messages).toBe(0);
  });

  it('does not let a check be used to reach other models', async () => {
    const { post } = await setup({}, { plans: fakePlans('pro') });
    expect((await post(headers({ 'X-Tinfoil-Model': 'kimi-k3-1-pro', 'X-Libertino-Check': '1' }))).status).toBe(403);
  });

  it('stops at the daily cost ceiling', async () => {
    const { post, sealed, quota } = await setup({ spent: SEALED_SPEND_PER_DAY.free });
    const res = await post();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' });
    expect(sealed.sent).toHaveLength(0);
    expect(quota.state.consumed).toBe(0);
  });

  it('charges a careful guess when the usage report is missing', async () => {
    const { post, sealed } = await setup();
    await (await post()).arrayBuffer();
    // 4 bytes in is 1 token, 8 bytes out is 2.
    expect(sealed.spends[0]).toBeCloseTo((1 * 4 + 2 * 20) / 1e6, 10);
  });

  it('gives the message back when Tinfoil fails', async () => {
    const down = await setup({ fail: true });
    expect((await down.post()).status).toBe(502);
    expect(down.quota.state.released).toBe(1);
    const busy = await setup({ status: 429 });
    const res = await busy.post();
    await res.arrayBuffer();
    expect(res.status).toBe(429);
    expect(busy.quota.state.released).toBe(1);
    expect(busy.sealed.spends).toEqual([]);
  });

  it('relays sealed voice notes under the voice limit', async () => {
    const ok = await setup();
    const h = headers({ 'X-Tinfoil-Model': SEALED_VOICE_MODEL, 'Content-Type': 'multipart/form-data; boundary=x' });
    expect((await ok.post(h, '/sealed/v1/audio/transcriptions')).status).toBe(200);
    expect(ok.sealed.sent[0].headers['Content-Type']).toBe('multipart/form-data; boundary=x');
    expect(ok.sealed.sent[0].headers).not.toHaveProperty('X-Tinfoil-Max-Output-Tokens');
    const limited = await setup({}, { voiceLimit: { take: async () => false } });
    expect((await limited.post(h, '/sealed/v1/audio/transcriptions')).status).toBe(429);
  });
});

describe('proofs and status', () => {
  it('relays a router with its proof, then that router is known', async () => {
    const { app } = await setup();
    const res = await app.request(`/sealed/router-attestation?nonce=${NONCE}`, { headers: { Origin: 'https://libertino.chat' } });
    expect(await res.text()).toBe('{"proof":1}');
    expect(res.headers.get('tinfoil-router-host')).toBe(HOST);
    expect(res.headers.get('access-control-expose-headers')).toContain('Tinfoil-Router-Host');
    expect((await app.request(`/sealed/.well-known/tinfoil-attestation?nonce=${NONCE}&enclave=${HOST}`)).status).toBe(200);
    expect((await app.request(`/sealed/.well-known/tinfoil-attestation?nonce=${NONCE}&enclave=evil.example`)).status).toBe(403);
    expect((await app.request(`/sealed/.well-known/tinfoil-attestation?nonce=../x&enclave=${HOST}`)).status).toBe(400);
  });

  it('is off, and says so, until the key is set', async () => {
    const app = makeTestApp();
    expect(await (await app.request('/sealed/status', { headers: { 'cf-ipcountry': 'US' } })).json()).toEqual({ enabled: false, country: 'US' });
    expect((await app.request('/sealed/v1/chat/completions', { method: 'POST', headers: headers(), body: SEALED_BYTES })).status).toBe(503);
  });

  it('closes the unsealed routes once chats are sealed', async () => {
    const { app } = await setup();
    const h = { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' };
    expect((await app.request('/v1/chat', { method: 'POST', headers: h, body: '{}' })).status).toBe(410);
    expect((await app.request('/v1/transcribe', { method: 'POST', headers: { ...h, 'Content-Type': 'audio/webm' }, body: 'x' })).status).toBe(410);
  });

  it('lets the browser send the sealing headers', async () => {
    const { app } = await setup();
    const res = await app.request('/sealed/v1/chat/completions', { method: 'OPTIONS', headers: { Origin: 'https://libertino.chat', 'Access-Control-Request-Method': 'POST' } });
    for (const name of ['Ehbp-Encapsulated-Key', 'X-Tinfoil-Enclave-Url', 'X-Tinfoil-Model', 'X-Libertino-Check', 'Tinfoil-SDK']) {
      expect(res.headers.get('access-control-allow-headers')).toContain(name);
    }
  });

  it('reads the usage report as a map', () => {
    expect(parseMetrics('prompt=1,new_field=9,completion=2,total=3')).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: null });
    expect(parseMetrics('prompt=1')).toBeNull();
    expect(parseMetrics('prompt=x,completion=2')).toBeNull();
    expect(parseMetrics(undefined)).toBeNull();
  });
});

describe('the line to Tinfoil', () => {
  const seen: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
  const server = http.createServer(async (request, response) => {
    const body = Buffer.concat(await collect(request as AsyncIterable<Buffer>));
    seen.push({ headers: request.headers, body });
    response.writeHead(200, { 'content-type': 'text/event-stream', 'ehbp-response-nonce': 'n1', trailer: 'X-Tinfoil-Usage-Metrics' });
    response.write('one');
    response.write('two');
    response.addTrailers({ 'X-Tinfoil-Usage-Metrics': 'prompt=5,completion=6' });
    response.end();
  });
  beforeAll(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', done)));
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it('adds the key and reads the usage trailer after the stream', async () => {
    const origin = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const upstream = createSealedUpstream({ apiKey: 'tk', origin });
    const reply = await upstream.send({ host: HOST, path: '/v1/chat/completions', headers: { 'Content-Type': 'application/json' }, body: SEALED_BYTES, signal: new AbortController().signal });
    expect(Buffer.concat(await collect(reply.body)).toString()).toBe('onetwo');
    expect(reply.usage()).toBe('prompt=5,completion=6');
    expect(reply.nonce).toBe('n1');
    expect(seen[0].headers.authorization).toBe('Bearer tk');
    expect(new Uint8Array(seen[0].body)).toEqual(SEALED_BYTES);
  });
});

describe('counters in Valkey', () => {
  const redis = connectTestRedis();
  const now = () => new Date('2026-12-16T10:00:30Z');
  beforeEach(async () => { await redis.flushdb(); });
  afterAll(async () => { await redis.quit(); });

  it('remembers routers and adds up a day of spending', async () => {
    const hosts = createSealedHosts(redis);
    expect(await hosts.known(HOST)).toBe(false);
    expect(await hosts.known('inference.tinfoil.sh')).toBe(true);
    await hosts.remember(HOST);
    expect(await hosts.known(HOST)).toBe(true);
    const spend = createSealedSpend(redis, now);
    await spend.add('u', 0.01);
    await spend.add('u', 0.0000001);
    expect(await spend.today('u')).toBeCloseTo(0.010001, 9);
    expect(await spend.today('other')).toBe(0);
  });

  it('allows enough checks for a full day of messages', async () => {
    await redis.set('c:d:u:2026-12-16', String(PLAN_LIMITS.free.messagesPerDay * 15 - 1));
    const q = createCheckQuota(redis, now);
    expect((await q.consume('u', 'free')).ok).toBe(true);
    expect((await q.consume('u', 'free')).ok).toBe(false);
  });
});
