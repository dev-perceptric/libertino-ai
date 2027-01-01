import type { Context, Handler } from 'hono';
import { creditsFor, MAX_PROMPT, type CreationKind, type MakeAnswer, type MakeRequest, type StudioModelInfo, type ModelList, type QuoteAnswer } from '@libertino/contracts';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import type { AuthEnv } from '../auth.js';
import { samplePrice, type StudioModel } from './catalog.js';
import { DEFAULT_MODELS, OrderProblem, type Order, type Studio } from './studio.js';

// The phone app's side of the studio: which models there are, what something would cost, making it, and how it's going.
// Chats do the same through mcp.ts. The words in a request are never logged.

const HTTP = { accepted: 202, notFound: 404, unprocessable: 422, unavailable: 503 } as const;
const MAX_PICTURES = 14;
const SHORT = 120;

const choice = z.string().min(1).max(SHORT).optional();
const prompt = (kind: CreationKind) => z.string().max(MAX_PROMPT[kind]);
const pictures = z.array(z.string().uuid()).max(MAX_PICTURES).optional();
const MakeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), prompt: prompt('image'), model: choice, aspect: choice, resolution: choice, quality: choice, pictures }),
  z.object({ kind: z.literal('video'), prompt: prompt('video'), model: choice, aspect: choice, resolution: choice, seconds: z.number().int().positive().optional(), sound: z.boolean().optional(), pictures }),
  z.object({ kind: z.literal('voice'), prompt: prompt('voice'), model: choice, voice: choice }),
  z.object({ kind: z.literal('song'), prompt: prompt('song'), model: choice }),
]);

const toOrder = (r: MakeRequest): Order => {
  switch (r.kind) {
    case 'image': { const { pictures: references, ...rest } = r; return { ...rest, references }; }
    case 'video': { const { pictures: [firstFrame] = [], ...rest } = r; return { ...rest, firstFrame }; }
    case 'voice': { const { prompt: text, ...rest } = r; return { ...rest, text }; }
    case 'song': return r;
  }
};

// Models that change a finished video or need a recorded voice have no place on the app's form yet.
const isOffered = (m: StudioModel): m is Exclude<StudioModel, { kind: 'listen' }> =>
  m.kind !== 'listen' && !(m.kind === 'video' && (m.upscales || m.needs.includes('video') || m.needs.includes('audio')));

const toInfo = (m: Exclude<StudioModel, { kind: 'listen' }>): StudioModelInfo => {
  const price = m.kind === 'voice' ? null : samplePrice(m);
  const plain = { resolutions: [], aspects: [], qualities: [], seconds: [], voices: [], sound: false, maxPictures: 0, needsPicture: false };
  const shared = {
    id: m.id, name: m.name, maker: m.maker, about: m.about, kind: m.kind, keepsNothing: m.keepsNothing, from: price === null ? null : creditsFor(price), isDefault: DEFAULT_MODELS[m.kind] === m.id,
  };
  if (m.kind === 'image') return { ...plain, ...shared, resolutions: m.resolutions, aspects: m.aspects, qualities: m.qualities, maxPictures: m.maxReferences, needsPicture: m.needsPicture };
  if (m.kind === 'video') {
    return { ...plain, ...shared, resolutions: m.resolutions, aspects: m.aspects, seconds: m.seconds, sound: m.audio, maxPictures: m.frames.includes('first_frame') ? 1 : 0, needsPicture: m.needs.includes('image') };
  }
  return m.kind === 'voice' ? { ...plain, ...shared, voices: m.voices } : { ...plain, ...shared };
};

const withStudio = async (c: Context<AuthEnv>, deps: AppDeps, work: (studio: Studio) => Promise<Response>): Promise<Response> => {
  if (!deps.studio) return c.json({ error: 'studio_closed' }, HTTP.unavailable);
  try {
    return await work(deps.studio);
  } catch (error) {
    if (error instanceof OrderProblem) return c.json({ error: 'problem', message: error.message }, HTTP.unprocessable);
    throw error;
  }
};

const ID = z.string().uuid();
const Named = z.object({ id: ID.optional() });

const readOrder = async (c: Context): Promise<{ order: Order; id?: string } | null> => {
  const body: unknown = await c.req.json().catch(() => null);
  const [request, named] = [MakeSchema.safeParse(body), Named.safeParse(body)];
  return request.success && named.success ? { order: toOrder(request.data), id: named.data.id } : null;
};

export const createModelsRoute = (deps: AppDeps): Handler<AuthEnv> => (c) =>
  withStudio(c, deps, async (studio) => c.json({ models: (await studio.models()).filter(isOffered).map(toInfo) } satisfies ModelList));

export const createQuoteRoute = (deps: AppDeps): Handler<AuthEnv> => (c) => withStudio(c, deps, async (studio) => {
  const asked = await readOrder(c);
  if (!asked) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return c.json(await studio.quote(c.get('userId'), asked.order) satisfies QuoteAnswer);
});

const wordsOf = (order: Order): string => ('text' in order ? order.text : 'prompt' in order ? order.prompt : '');

export const createMakeRoute = (deps: AppDeps): Handler<AuthEnv> => (c) => withStudio(c, deps, async (studio) => {
  const asked = await readOrder(c);
  // A price can be asked without words. Making something needs them.
  if (!asked || !wordsOf(asked.order).trim()) return c.json({ error: 'invalid_request' }, HTTP.unprocessable);
  return c.json(await studio.start(c.get('userId'), asked.order, asked.id) satisfies MakeAnswer, HTTP.accepted);
});

export const createCreationRoute = (deps: AppDeps): Handler<AuthEnv> => (c) => withStudio(c, deps, async (studio) => {
  const id = ID.safeParse(c.req.param('id'));
  const creation = id.success ? await studio.wait(c.get('userId'), id.data, 0) : null;
  return creation ? c.json(creation) : c.json({ error: 'not_found' }, HTTP.notFound);
});
