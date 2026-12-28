import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import type { Handler } from 'hono';
import { CREATION_KINDS, USAGE_DAYS, type CreationKind, type CreationList, type CreditHistory, type StudioInfo } from '@libertino/contracts';
import type { AppDeps } from '../app.js';
import type { AuthEnv } from '../auth.js';
import { typeOfName, type Media } from './media.js';
import { OrderProblem } from './studio.js';

// The web page's side of the studio: balance, gallery and uploads. And the public file links.

const PAGE = 24;
const HTTP = { partial: 206, noContent: 204, notFound: 404, unprocessable: 422, badRange: 416, unavailable: 503 } as const;
const A_DAY = 86_400;

export const createStudioInfoRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (deps.studio) return c.json(await deps.studio.info(c.get('userId')));
  const closed: StudioInfo = { open: false, credits: await deps.credits.balance(c.get('userId')), card: false, crypto: false, connectUrl: `${deps.config.billing.apiUrl}/mcp` };
  return c.json(closed);
};

export const createGalleryRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const kind = c.req.query('kind');
  if (kind !== undefined && !(CREATION_KINDS as readonly string[]).includes(kind)) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  // One more than a page tells whether there is another.
  const found = (await deps.studio?.list(c.get('userId'), { limit: PAGE + 1, before: c.req.query('before'), kind: kind as CreationKind | undefined })) ?? [];
  const body: CreationList = { creations: found.slice(0, PAGE), next: found.length > PAGE ? found[PAGE - 1].id : null };
  return c.json(body);
};

// Where the credits went. It also answers while the studio is closed, because the balance is still there.
export const createCreditHistoryRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  const [userId, before] = [c.get('userId'), c.req.query('before')];
  // The chart comes with the first page only.
  const [found, used] = await Promise.all([deps.credits.lines(userId, { limit: PAGE + 1, before }), before ? [] : deps.credits.used(userId, USAGE_DAYS + 1)]);
  return c.json({ lines: found.slice(0, PAGE), next: found.length > PAGE ? found[PAGE - 1].id : null, used } satisfies CreditHistory);
};

export const createRemoveRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (await deps.social?.isWaitingFor(c.get('userId'), c.req.param('id') ?? '')) {
    return c.json({ error: 'problem', message: 'A scheduled post still needs this one. Cancel the post first, and then you can delete it.' }, HTTP.unprocessable);
  }
  const removed = await deps.studio?.remove(c.get('userId'), c.req.param('id') ?? '');
  return removed ? c.body(null, HTTP.noContent) : c.json({ error: 'not_found' }, HTTP.notFound);
};

export const createUploadRoute = (deps: AppDeps): Handler<AuthEnv> => async (c) => {
  if (!deps.studio) return c.json({ error: 'studio_closed' }, HTTP.unavailable);
  if (!c.req.raw.body) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  try {
    return c.json(await deps.studio.upload(c.get('userId'), Readable.fromWeb(c.req.raw.body as unknown as WebStream)));
  } catch (error) {
    if (error instanceof OrderProblem) return c.json({ error: 'problem', message: error.message }, HTTP.unprocessable);
    throw error;
  }
};

const RANGE = /^bytes=(\d*)-(\d*)$/;

// Browsers ask for a video in parts so people can jump around in it.
const partOf = (header: string | undefined, size: number): { start: number; end: number } | 'bad' | null => {
  const match = header ? RANGE.exec(header) : null;
  if (!match || (match[1] === '' && match[2] === '')) return null;
  const start = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === '' || match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start > end || start >= size ? 'bad' : { start, end };
};

export const createFileRoute = (media: Media): Handler => async (c) => {
  const file = media.pathOf(c.req.param('name') ?? '');
  const size = file ? (await stat(file).catch(() => null))?.size : undefined;
  if (!file || size === undefined) return c.json({ error: 'not_found' }, HTTP.notFound);
  const type = typeOfName(file);
  const headers: Record<string, string> = {
    'Content-Type': type?.mime ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': `private, max-age=${A_DAY}`,
    // Files come from models and from people, so a browser shows them and never runs anything inside them.
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox",
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
    ...(c.req.query('download') !== undefined ? { 'Content-Disposition': `attachment; filename="libertino.${type?.ext ?? 'bin'}"` } : {}),
  };
  const part = partOf(c.req.header('range'), size);
  if (part === 'bad') return c.body(null, HTTP.badRange, { 'Content-Range': `bytes */${size}` });
  const { start, end } = part ?? { start: 0, end: size - 1 };
  headers['Content-Length'] = String(end - start + 1);
  if (part) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const stream = c.req.method === 'HEAD' ? null : (Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream);
  return new Response(stream, { status: part ? HTTP.partial : 200, headers });
};
