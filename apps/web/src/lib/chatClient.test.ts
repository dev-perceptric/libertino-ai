import { it, expect, vi, beforeEach } from 'vitest';
import type { SseEvent } from '@libertino/contracts';

const signOut = vi.fn(async () => {});

const assign = vi.fn();
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
  vi.stubGlobal('location', { assign, origin: 'https://app.test' });
  signOut.mockClear();
  assign.mockClear();
});

const { streamChat, transcribe, VOICE_FAILED } = await import('./chatClient');

const run = async (response: Response) => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  const events: SseEvent[] = [];
  await streamChat({ messages: [{ role: 'user', content: 'hi' }], model: 'fast' }, 'tok-1', (e) => events.push(e), new AbortController().signal, signOut);
  return { events, fetchMock };
};

it('maps 429 JSON to an error event', async () => {
  const { events } = await run(new Response(JSON.stringify({ error: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' }), { status: 429 }));
  expect(events).toEqual([{ type: 'error', code: 'quota_exceeded', resetAt: '2026-12-17T00:00:00.000Z' }]);
});

it('maps a non-JSON failure to provider_failed', async () => {
  const { events } = await run(new Response('bad gateway', { status: 502 }));
  expect(events).toEqual([{ type: 'error', code: 'provider_failed' }]);
});

it('401 signs the user out and sends them to /login', async () => {
  const { events } = await run(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }));
  expect(signOut).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith('/login');
  expect(events).toEqual([]);
});

it('streams SSE events in order, even when split across chunks', async () => {
  const wire = 'event: delta\ndata: {"type":"delta","text":"Hel"}\n\nevent: delta\ndata: {"type":"delta","text":"lo"}\n\nevent: done\ndata: {"type":"done","inputTokens":3,"outputTokens":2,"remainingToday":24}\n\n';
  const enc = new TextEncoder();
  const body = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(wire.slice(0, 20)));
      c.enqueue(enc.encode(wire.slice(20, 75)));
      c.enqueue(enc.encode(wire.slice(75)));
      c.close();
    },
  });
  const { events, fetchMock } = await run(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  expect(events).toEqual([
    { type: 'delta', text: 'Hel' },
    { type: 'delta', text: 'lo' },
    { type: 'done', inputTokens: 3, outputTokens: 2, remainingToday: 24 },
  ]);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.test/v1/chat');
  expect(init.method).toBe('POST');
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok-1');
  expect(JSON.parse(String(init.body))).toEqual({ messages: [{ role: 'user', content: 'hi' }], model: 'fast' });
});

it('stops waiting the moment the signal aborts, even if the request hangs', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  const controller = new AbortController();
  const pending = streamChat({ messages: [{ role: 'user', content: 'hi' }], model: 'fast' }, 'tok-1', () => {}, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
});

it('stops waiting the moment the signal aborts, even if the stream hangs', async () => {
  const body = new ReadableStream<Uint8Array>({ start: () => {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })));
  const controller = new AbortController();
  const pending = streamChat({ messages: [{ role: 'user', content: 'hi' }], model: 'fast' }, 'tok-1', () => {}, controller.signal);
  await new Promise((r) => setTimeout(r, 0));
  controller.abort();
  await expect(pending).rejects.toThrow();
});

const voice = new Blob(['abc'], { type: 'audio/webm;codecs=opus' });

it('sends a voice note as raw audio and returns the words', async () => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ text: 'hello there' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(transcribe(voice, 'tok-1', signOut)).resolves.toBe('hello there');
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.test/v1/transcribe');
  expect(init.method).toBe('POST');
  expect(init.headers).toEqual({ Authorization: 'Bearer tok-1', 'Content-Type': 'audio/webm' });
  expect(init.body).toBe(voice);
});

it('a failed voice note throws a plain message', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'provider_failed' }), { status: 502 })));
  await expect(transcribe(voice, 'tok-1', signOut)).rejects.toThrow(VOICE_FAILED);
});

it('a voice note refused for login signs the user out', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })));
  await expect(transcribe(voice, 'tok-1', signOut)).rejects.toThrow();
  expect(signOut).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith('/login');
});
