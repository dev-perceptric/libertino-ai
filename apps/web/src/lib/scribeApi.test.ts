import { afterEach, describe, expect, it, vi } from 'vitest';
import { readEvents, writeNote, ScribeApiError } from './scribeApi';

const sse = (events: object[]) => events.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`).join('');

const streamOf = (text: string, cut: number) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      const bytes = new TextEncoder().encode(text);
      controller.enqueue(bytes.slice(0, cut));
      controller.enqueue(bytes.slice(cut));
      controller.close();
    },
  });

afterEach(() => vi.unstubAllGlobals());

describe('readEvents', () => {
  it('returns whole events and keeps a partial one for later', () => {
    const { events, rest } = readEvents(`${sse([{ type: 'text', text: 'A' }])}event: x\ndata: {"ty`);
    expect(events).toEqual([{ type: 'text', text: 'A' }]);
    expect(rest).toBe('event: x\ndata: {"ty');
  });
});

describe('writeNote', () => {
  const request = { transcript: 'hi', noteStyle: 'soap', specialty: 'Pediatrics' } as const;

  it('hands over each piece of text, split anywhere, and ends with the count', async () => {
    vi.stubEnv('NEXT_PUBLIC_GATEWAY_URL', 'https://api.test');
    const body = sse([{ type: 'text', text: '## Plan\n' }, { type: 'text', text: 'Rest' }, { type: 'done', used: 3, limit: 20 }]);
    const fetchMock = vi.fn(async () => new Response(streamOf(body, 17)));
    vi.stubGlobal('fetch', fetchMock);
    const pieces: string[] = [];
    await expect(writeNote(request, (text) => pieces.push(text))).resolves.toEqual({ used: 3, limit: 20 });
    expect(pieces.join('')).toBe('## Plan\nRest');
    expect(fetchMock).toHaveBeenCalledWith('https://api.test/scribe/note', expect.objectContaining({ credentials: 'include' }));
  });

  it('turns a full month into a quota error with its reset time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'quota_exceeded', resetAt: '2027-01-01T00:00:00.000Z' }, { status: 429 })));
    const error = await writeNote(request, () => {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ScribeApiError);
    expect(error).toMatchObject({ code: 'quota_exceeded', resetAt: '2027-01-01T00:00:00.000Z' });
  });

  it('turns an error event into a provider error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([{ type: 'error', code: 'provider_failed' }]))));
    await expect(writeNote(request, () => {})).rejects.toMatchObject({ code: 'provider_failed' });
  });
});
