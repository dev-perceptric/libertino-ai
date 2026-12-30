import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import type { Handler } from 'hono';
import { creditsFor, KEEP_DAYS, type Creation } from '@libertino/contracts';
import { z } from 'zod4';
import type { AppDeps } from '../app.js';
import { bearerOf } from '../auth.js';
import type { Social } from '../social/social.js';
import { registerSocial, SOCIAL_INSTRUCTIONS } from '../social/tools.js';
import { samplePrice, type StudioModel } from './catalog.js';
import { EDIT_SIZES, JOINS, MAX_CLIPS, SHAPES } from './editor.js';
import { RECIPES, recipeText } from './recipes.js';
import { DEFAULT_MODELS, OrderProblem, type Order, type Studio } from './studio.js';
import { VIEWER_HTML, VIEWER_MIME, VIEWER_URI } from './viewer.js';

// The connection for ChatGPT, Claude, Codex, Grok and any other app that speaks MCP. Sign-in is OAuth with Clerk.

const QUICK_WAIT_MS = 45_000;
const VIDEO_WAIT_MS = 15_000;
const LIST_LIMIT = 50;
const MAX_WORDS = 6000;
const MAX_VOICE_LETTERS = 10_000;
const BIG_PRICE = 100;
const SAMPLE_VOICES = 40;

const INSTRUCTIONS = [
  'Libertino makes pictures, videos, voices and songs, and edits them together, with more than 200 AI models. Making things is paid with credits; one credit is one US cent.',
  `Before anything that costs more than ${BIG_PRICE} credits, or before several creations at once, call check_price and tell the person the total. Go on once they agree. Small ones can be made straight away.`,
  'Every finished creation has an id. Pass ids to other tools to build on it: a picture can start a video, a voice and a song can go into an edit.',
  'Videos take a few minutes. When a creation is still being made, call check_creation with its id. Never make it again to check on it, because that costs credits twice.',
  'For an ad, a short film, product photos, a talking presenter or a narrated story, read get_recipe first.',
  'Longer videos are several clips joined with edit_video. Editing is free, and captions written by ear cost about a credit a minute.',
  'If something fails, its credits have already gone back. Say so, and offer another model or wording.',
  'Credits and plans are looked after in the person’s own Libertino account, outside this chat. If there aren’t enough credits, say so kindly and offer something that costs less. Don’t sell anything or link to a payment page.',
  'Use friendly, plain words with the person. Give them the link to what was made.',
].join('\n');

// Claude's directory takes no tool that makes pictures, video or audio with AI. The connection listed there works on
// the person's own files and social pages, and never mentions the studio's other tools.
const EDITING_INSTRUCTIONS = [
  'Libertino edits the person’s own pictures, videos and sounds, and posts them to their own social pages.',
  'Start with import_file for a file they link to or attach, or list_creations for what is already in their Libertino gallery. Everything there has an id. Pass ids to the other tools.',
  'edit_video cuts, joins and reshapes clips, and adds a voiceover, music and captions. It is free, apart from captions written by ear, which cost about a credit a minute, like listen. One credit is one US cent.',
  'When an edit is still being made, call check_creation with its id. Never start it again to check on it.',
  'If something fails, its credits have already gone back.',
  'Credits and plans are looked after in the person’s own Libertino account, outside this chat. If there aren’t enough credits, say so kindly. Don’t sell anything or link to a payment page.',
  'Use friendly, plain words with the person. Give them the link to the finished file.',
].join('\n');

const id = z.string().describe('The id of a creation, as given by the tool that made it');
const model = (kind: keyof typeof DEFAULT_MODELS) => z.string().optional().describe(`A model id from list_models. Leave it out for ${DEFAULT_MODELS[kind]}.`);
const prompt = (what: string) => z.string().min(1).max(MAX_WORDS).describe(what);
const aspect = z.string().optional().describe('Shape, such as 16:9, 9:16 or 1:1');

const imageFields = {
  prompt: prompt('What the picture should show: subject, setting, light and style. For a change to a reference picture, say what changes and what stays.'),
  model: model('image'),
  aspect,
  resolution: z.string().optional().describe('Such as 1K, 2K or 4K. Larger costs more.'),
  quality: z.string().optional().describe('For models that offer it: low, medium or high'),
  references: z.array(id).max(14).optional().describe('Pictures to change or to keep a person, product or style from'),
  transparent: z.boolean().optional().describe('A see-through background, on models that can'),
};
const videoFields = {
  prompt: prompt('What happens, how the camera moves, and any sounds or spoken words'),
  model: model('video'),
  seconds: z.number().optional().describe('Length in whole seconds. Each model has its own choices; list_models shows them.'),
  aspect,
  resolution: z.string().optional().describe('Such as 720p or 1080p. Larger costs more.'),
  sound: z.boolean().optional().describe('Whether the video has its own sound. On by default where the model can.'),
  first_frame: id.optional().describe('A picture the video starts from'),
  last_frame: id.optional().describe('A picture the video ends on'),
  references: z.array(id).max(10).optional().describe('Pictures of people, products or styles to keep, without starting from them'),
  voice: id.optional().describe('A voice for the person in the picture to speak, for talking models such as heygen/avatar-iv'),
};
const changeFields = {
  video: id.describe('The video to change'),
  how: z.enum(['edit', 'extend', 'sharpen']).describe('edit changes what is in it, extend continues it, sharpen raises its resolution'),
  prompt: z.string().max(MAX_WORDS).default('').describe('What should change, or what happens next. Not needed for sharpen.'),
  model: z.string().optional().describe('A model id from list_models. Leave it out for a good default.'),
  seconds: z.number().optional().describe('For extend: how many seconds to add'),
  resolution: z.string().optional(),
};
const voiceFields = {
  text: z.string().min(1).max(MAX_VOICE_LETTERS).describe('The words to say, in any language the model speaks'),
  model: model('voice'),
  voice: z.string().optional().describe('A voice name from list_models with this model’s id'),
  style: z.string().max(500).optional().describe('How to say it, such as warm and slow. Not every model listens to this.'),
  speed: z.number().min(0.5).max(2).optional(),
};
const songFields = {
  prompt: prompt('The style, mood, instruments and tempo, with lyrics if it should be sung. Say “instrumental” for no singing.'),
  model: model('song'),
};
const editFields = {
  clips: z.array(z.object({
    id,
    from: z.number().min(0).optional().describe('Start at this second of the clip'),
    to: z.number().positive().optional().describe('Stop at this second of the clip'),
    seconds: z.number().positive().max(120).optional().describe('For a picture: how long to show it. 4 by default.'),
    speed: z.number().min(0.5).max(2).optional(),
    mute: z.boolean().optional().describe('Leave out the clip’s own sound'),
  })).min(1).max(MAX_CLIPS).describe('Videos and pictures, in order'),
  shape: z.enum(SHAPES).optional().describe('Follows the first clip by default'),
  size: z.enum(EDIT_SIZES).optional().describe('1080p by default'),
  fit: z.enum(['fill', 'whole']).optional().describe('fill crops each clip to the shape, whole shows all of it with bars. fill by default.'),
  join: z.enum(JOINS).optional().describe('How one clip becomes the next. cut by default.'),
  voiceover: z.object({ id, start: z.number().min(0).optional() }).optional().describe('A voice over the whole video. The last picture holds until the voice ends.'),
  music: z.object({ id, volume: z.number().min(0).max(1).optional() }).optional().describe('Music under everything. It repeats to fit, quietens under speech and fades at the end.'),
  captions: z.union([z.literal('auto'), z.array(z.object({ from: z.number().min(0), to: z.number().positive(), text: z.string().max(200) })).max(300)]).optional()
    .describe('"auto" writes down what is said and times it, or give your own lines'),
};

type Fields<T extends z.ZodRawShape> = z.infer<z.ZodObject<T>>;
const toImage = (a: Fields<typeof imageFields>): Order => ({ kind: 'image', ...a });
const toVideo = ({ first_frame, last_frame, ...a }: Fields<typeof videoFields>): Order => ({ kind: 'video', ...a, firstFrame: first_frame, lastFrame: last_frame });
const toChange = (a: Fields<typeof changeFields>): Order => ({ kind: 'change', ...a });
const toVoice = (a: Fields<typeof voiceFields>): Order => ({ kind: 'voice', ...a });
const toSong = (a: Fields<typeof songFields>): Order => ({ kind: 'song', ...a });
const toEdit = (a: Fields<typeof editFields>): Order => ({ kind: 'edit', ...a });

const creationShape = z.object({
  id: z.string(), kind: z.string(), status: z.string(), url: z.string().nullable(), model: z.string().nullable(), modelName: z.string().nullable(), credits: z.number(), refunded: z.boolean(),
  seconds: z.number().nullable(), width: z.number().nullable(), height: z.number().nullable(), problem: z.string().nullable(), expiresAt: z.string(),
});
const creationsOutput = { creations: z.array(creationShape), creditsLeft: z.number().optional() };

const CARD = { ui: { resourceUri: VIEWER_URI }, 'ui/resourceUri': VIEWER_URI, 'openai/outputTemplate': VIEWER_URI };
// Every tool answers all three questions, because the app directories turn down one that leaves an answer out.
const READS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const MAKES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const day = (iso: string): string => iso.slice(0, 10);
const credits = (n: number): string => `${n} ${n === 1 ? 'credit' : 'credits'}`;
const lengthOf = (c: Creation): string => (c.seconds ? `, ${c.seconds.toFixed(1)} seconds` : '');

const describe = (c: Creation): string => {
  if (c.status === 'done') return `Done: ${c.kind} ${c.id}${c.width ? ` (${c.width}×${c.height})` : ''}${lengthOf(c)}, ${credits(c.credits)}. Link, kept until ${day(c.expiresAt)}: ${c.url}`;
  if (c.status === 'failed') return `Didn’t work: ${c.kind} ${c.id}. ${c.problem ?? ''}${c.refunded ? ` You have ${credits(c.credits)} back.` : ''}`;
  return `Still being made: ${c.kind} ${c.id}. Call check_creation with this id in a moment. Don’t make it again.`;
};

const say = (text: string, structuredContent?: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) });

const modelLine = (m: StudioModel): string => {
  const price = samplePrice(m);
  const from = price === null ? '' : `from ${credits(creditsFor(price))}`;
  const details = m.kind === 'image' ? [m.resolutions.join('/'), m.maxReferences > 0 ? `takes up to ${m.maxReferences} pictures` : 'words only', m.needsPicture ? 'needs a picture' : '']
    : m.kind === 'video' ? [
      m.resolutions.join('/'), m.seconds.length > 0 ? `${m.seconds.length > 4 ? `${m.seconds[0]}–${m.seconds.at(-1)}` : m.seconds.join('/')} s` : '', m.audio ? 'with sound' : '',
      m.frames.length > 0 ? 'can start from a picture' : '', m.upscales ? 'for change_video: sharpen' : '', m.tasks.length > 0 ? `can ${m.tasks.join(', ')}` : '', m.needs.includes('audio') ? 'makes a person talk, needs a voice' : '',
    ]
      : m.kind === 'voice' ? [m.voices.length > 1 ? `${m.voices.length} voices` : ''] : [];
  return `${m.id}: ${m.name} by ${m.maker}. ${[...details, m.keepsNothing ? 'keeps nothing' : '', m.kind === 'voice' || m.kind === 'listen' ? '' : from].filter(Boolean).join(', ')}`;
};

// 'studio' has every tool. 'social' is the one in Claude's directory: editing and posting, and nothing made with AI.
export type Connection = 'studio' | 'social';
const PATHS: Record<Connection, string> = { studio: '/mcp', social: '/mcp/social' };

export const buildServer = (studio: Studio, userId: string, apiUrl: string, social: Social | null = null, connection: Connection = 'studio'): McpServer => {
  const makes = connection === 'studio';
  const instructions = makes ? INSTRUCTIONS : EDITING_INSTRUCTIONS;
  const server = new McpServer(
    { name: 'libertino', title: 'Libertino', version: '1.0.0', websiteUrl: 'https://libertino.chat', icons: [{ src: 'https://libertino.chat/icon.svg', mimeType: 'image/svg+xml' }] },
    { instructions: social ? `${instructions}\n${SOCIAL_INSTRUCTIONS}` : instructions },
  );

  const names = async (creations: Creation[]) => {
    const models = await studio.models().catch(() => [] as StudioModel[]);
    return creations.map((c) => ({ ...c, modelName: models.find((m) => m.id === c.model)?.name ?? c.model }));
  };

  // Problems are ordinary answers, so the assistant can explain them and try something else.
  const answer = async (work: () => Promise<CallToolResult>): Promise<CallToolResult> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof OrderProblem) return { ...say(error.message), isError: true };
      throw error;
    }
  };

  const shown = async (creations: Creation[], creditsLeft?: number): Promise<CallToolResult> => {
    const text = [...creations.map(describe), ...(creditsLeft === undefined ? [] : [`${credits(creditsLeft)} left.`])].join('\n');
    const result = say(text, { creations: await names(creations), ...(creditsLeft === undefined ? {} : { creditsLeft }) });
    // A small copy lets the assistant see what it made and judge it.
    for (const c of creations) {
      const data = c.status === 'done' && c.kind === 'image' && creations.length === 1 ? await studio.preview(userId, c.id) : null;
      if (data) result.content.push({ type: 'image', data, mimeType: 'image/jpeg' });
    }
    return result;
  };

  const make = (order: Order, waitMs: number) => answer(async () => {
    const { creation } = await studio.start(userId, order);
    const later = (await studio.wait(userId, creation.id, waitMs)) ?? creation;
    return shown([later], (await studio.info(userId)).credits);
  });

  server.registerResource('creation', VIEWER_URI, { title: 'Libertino creation', mimeType: VIEWER_MIME }, async () => ({
    contents: [{
      uri: VIEWER_URI, mimeType: VIEWER_MIME, text: VIEWER_HTML,
      _meta: { ui: { csp: { resourceDomains: [apiUrl], connectDomains: [] }, prefersBorder: false }, 'openai/widgetDescription': 'Shows the finished picture, video or sound, or its progress.' },
    }],
  }));

  if (makes) {
    server.registerTool('list_models', {
      title: 'See the models',
      description: 'Lists the AI models for pictures, videos, voices, songs or listening, with what each can do and its price. Give one voice model’s id to see its voices.',
      inputSchema: z.object({
        kind: z.enum(['image', 'video', 'voice', 'song', 'listen']),
        search: z.string().optional().describe('Part of a model, maker or voice name'),
      }),
      annotations: READS,
    }, ({ kind, search }) => answer(async () => {
      const all = (await studio.models()).filter((m) => m.kind === kind);
      const exact = all.find((m) => m.id === search);
      if (exact?.kind === 'voice') return say(`${modelLine(exact)}\nVoices: ${exact.voices.join(', ') || 'chosen by the model'}`);
      const wanted = search?.toLowerCase();
      const found = wanted ? all.filter((m) => `${m.id} ${m.name} ${m.maker}`.toLowerCase().includes(wanted) || (m.kind === 'voice' && m.voices.some((v) => v.toLowerCase().includes(wanted)))) : all;
      const lines = [...found].sort((a, b) => b.created - a.created).map((m) => {
        const voices = m.kind === 'voice' && wanted ? m.voices.filter((v) => v.toLowerCase().includes(wanted)).slice(0, SAMPLE_VOICES) : [];
        return modelLine(m) + (voices.length > 0 ? `\n  Matching voices: ${voices.join(', ')}` : '');
      });
      return say(lines.length > 0 ? `${lines.length} models. The default is ${DEFAULT_MODELS[kind]}.\n${lines.join('\n')}` : 'No model matches that.');
    }));

    server.registerTool('check_price', {
      title: 'Check a price',
      description: 'Says how many credits a creation would take, without making it. Fill in only the part for what will be made, with the same settings.',
      inputSchema: z.object({
        image: z.object(imageFields).partial({ prompt: true }).optional(),
        video: z.object(videoFields).partial({ prompt: true }).optional(),
        change: z.object(changeFields).optional(),
        voice: z.object(voiceFields).optional(),
        song: z.object(songFields).partial({ prompt: true }).optional(),
        edit: z.object(editFields).optional(),
        count: z.number().int().min(1).max(50).default(1).describe('How many of these'),
      }),
      annotations: READS,
    }, (a) => answer(async () => {
      const orders: Order[] = [
        ...(a.image ? [toImage({ prompt: '', ...a.image })] : []), ...(a.video ? [toVideo({ prompt: '', ...a.video })] : []), ...(a.change ? [toChange(a.change)] : []),
        ...(a.voice ? [toVoice(a.voice)] : []), ...(a.song ? [toSong({ prompt: '', ...a.song })] : []), ...(a.edit ? [toEdit(a.edit)] : []),
      ];
      if (orders.length === 0) throw new OrderProblem('Say what to price: image, video, change, voice, song or edit.');
      const quotes = await Promise.all(orders.map((order) => studio.quote(userId, order)));
      const total = quotes.reduce((sum, q) => sum + q.credits, 0) * a.count;
      const { credits: balance } = await studio.info(userId);
      const each = quotes.map((q) => `${q.model ?? 'Editing'}: ${q.credits === 0 ? 'free' : `${credits(q.credits)} each`}`);
      return say(`${each.join('\n')}\nTotal for ${a.count}: ${credits(total)} ($${(total / 100).toFixed(2)}). There are ${balance} credits left.`);
    }));

    server.registerTool('make_image', {
      title: 'Make a picture',
      description: 'Makes a picture from words, or changes pictures given in references. Uses credits.',
      inputSchema: z.object(imageFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: { ...CARD, 'openai/toolInvocation/invoking': 'Making your picture', 'openai/toolInvocation/invoked': 'Your picture is here' },
    }, (a) => make(toImage(a), QUICK_WAIT_MS));

    server.registerTool('make_video', {
      title: 'Make a video',
      description: 'Makes one video clip from words, from a first picture, or of a person speaking a voice. Takes a few minutes and uses credits. For clips longer than the model allows, make several and join them with edit_video.',
      inputSchema: z.object(videoFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: { ...CARD, 'openai/toolInvocation/invoking': 'Starting your video', 'openai/toolInvocation/invoked': 'Your video is on its way' },
    }, (a) => make(toVideo(a), VIDEO_WAIT_MS));

    server.registerTool('change_video', {
      title: 'Change a video with AI',
      description: 'Changes what is in a video (a color, an object, the weather), continues it, or sharpens it. Uses credits. For cutting, joining, music, voiceover or captions use edit_video, which is free.',
      inputSchema: z.object(changeFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: CARD,
    }, (a) => make(toChange(a), VIDEO_WAIT_MS));

    server.registerTool('make_voice', {
      title: 'Make a voice',
      description: 'Reads words aloud in a chosen voice. Uses credits.',
      inputSchema: z.object(voiceFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: CARD,
    }, (a) => make(toVoice(a), QUICK_WAIT_MS));

    server.registerTool('make_song', {
      title: 'Make a song',
      description: 'Makes a song or an instrumental from a description, with lyrics if you give them. Uses credits.',
      inputSchema: z.object(songFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: CARD,
    }, (a) => make(toSong(a), QUICK_WAIT_MS));

    server.registerTool('get_recipe', {
      title: 'Open a recipe',
      description: `Step-by-step ways to make common things: ${RECIPES.map((r) => `${r.id} (${r.about})`).join(' ')}`,
      inputSchema: z.object({ id: z.enum(RECIPES.map((r) => r.id) as [string, ...string[]]) }), annotations: READS,
    }, async (a) => say(recipeText(RECIPES.find((r) => r.id === a.id)!)));

    for (const recipe of RECIPES) {
      server.registerPrompt(recipe.id, { title: recipe.title, description: recipe.about, argsSchema: z.object({ about: z.string().optional().describe('What it’s for') }) }, ({ about }) => ({
        messages: [{ role: 'user' as const, content: { type: 'text' as const, text: `Let’s make this with Libertino.${about ? ` It’s for: ${about}` : ''}\n\n${recipeText(recipe)}` } }],
      }));
    }
  }

  server.registerTool('edit_video', {
    title: 'Edit a video',
    description: 'The video editor. Cuts and joins clips and pictures, changes the shape for each platform, and adds a voiceover, music and captions. Free, apart from captions written by ear at about a credit a minute.',
    inputSchema: z.object(editFields), outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: { ...CARD, 'openai/toolInvocation/invoking': 'Editing your video', 'openai/toolInvocation/invoked': 'Your edit is ready' },
  }, (a) => make(toEdit(a), QUICK_WAIT_MS));

  server.registerTool('take_frame', {
    title: 'Take a picture from a video',
    description: 'Saves one moment of a video as a picture. Free. The end of one clip makes a good first frame for the next.',
    inputSchema: z.object({ video: id, at: z.union([z.number().min(0), z.literal('end')]).default('end').describe('A second in the video, or "end"') }),
    outputSchema: z.object(creationsOutput), annotations: MAKES, _meta: CARD,
  }, (a) => make({ kind: 'still', ...a }, QUICK_WAIT_MS));

  const hearing = z.object({ id, model: model('listen'), language: z.string().max(10).optional().describe('A language code such as en or vi, if known') });
  server.registerTool('listen', {
    title: 'Write down what is said',
    description: 'Listens to a voice, song or video and writes down the words with their times. Uses about a credit a minute.',
    inputSchema: (makes ? hearing : hearing.omit({ model: true })) as typeof hearing,
    annotations: MAKES,
  }, (a) => answer(async () => {
    const heard = await studio.listen(userId, a.id, a);
    const times = heard.words.map((w) => `${w.start.toFixed(2)} ${w.text}`).join(' | ');
    return say(`${heard.text}\n\n${times ? `Word start times in seconds: ${times}\n\n` : ''}${credits(heard.credits)} used, ${heard.creditsLeft} left.`);
  }));

  server.registerTool('import_file', {
    title: 'Bring in a file',
    description: `Brings in the person’s own picture, video or sound so the other tools can use it. Give a public https link straight to the file, or an attached file. On app.libertino.chat/studio they can also add files from their device.`,
    inputSchema: z.object({
      url: z.string().optional().describe('A public https link straight to a file'),
      file: z.object({ download_url: z.string(), file_id: z.string(), mime_type: z.string().optional(), file_name: z.string().optional() }).optional().describe('A file attached to the chat'),
    }),
    outputSchema: z.object(creationsOutput), annotations: { ...MAKES, openWorldHint: true }, _meta: { ...CARD, 'openai/fileParams': ['file'] },
  }, (a) => answer(async () => {
    const link = a.file?.download_url ?? a.url;
    if (!link) throw new OrderProblem('Give a link or attach a file.');
    return shown([await studio.bring(userId, link)]);
  }));

  server.registerTool('check_creation', {
    title: 'Check on a creation',
    description: 'Says how a creation is coming along and shows it once it is done. Free.',
    inputSchema: z.object({ id, wait: z.boolean().default(true).describe('Wait a little for it to finish') }),
    outputSchema: z.object(creationsOutput), annotations: READS, _meta: CARD,
  }, (a) => answer(async () => {
    const found = await studio.wait(userId, a.id, a.wait ? QUICK_WAIT_MS : 0);
    if (!found) throw new OrderProblem(`There’s no creation with the id ${a.id}.`);
    return shown([found], (await studio.info(userId)).credits);
  }));

  server.registerTool('list_creations', {
    title: 'See what you made',
    description: `Lists recent creations, newest first. Files are kept for ${KEEP_DAYS} days.`,
    inputSchema: z.object({ kind: z.enum(['image', 'video', 'voice', 'song']).optional(), limit: z.number().int().min(1).max(LIST_LIMIT).default(12) }),
    outputSchema: z.object(creationsOutput), annotations: READS, _meta: CARD,
  }, (a) => answer(async () => {
    const found = await studio.list(userId, a);
    return found.length > 0 ? shown(found) : say('Nothing has been made yet.', { creations: [] });
  }));

  server.registerTool('get_balance', {
    title: 'See your credits',
    description: 'Says how many credits are left. One credit is one US cent.',
    inputSchema: z.object({}), annotations: READS,
  }, () => answer(async () => {
    const { credits: balance } = await studio.info(userId);
    return say(`${balance} credits left ($${(balance / 100).toFixed(2)}). They’re looked after in the person’s Libertino account.`);
  }));

  if (social) registerSocial(server, social, userId, answer);

  return server;
};

const MAX_MCP_BYTES = 1024 * 1024;

export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';

// Tells a connecting app where to sign in.
export const createMetadataRoute = (deps: AppDeps, connection: Connection = 'studio'): Handler => (c) =>
  c.json({
    resource: `${deps.config.billing.apiUrl}${PATHS[connection]}`,
    authorization_servers: [deps.config.clerkIssuer],
    // Only who it is. The studio never asks for an email address.
    scopes_supported: ['openid', 'profile', 'offline_access'],
    bearer_methods_supported: ['header'],
    resource_name: 'Libertino',
    resource_documentation: 'https://libertino.chat',
  });

export const createMcpRoute = (deps: AppDeps, connection: Connection = 'studio'): Handler => {
  const { studio, social } = deps;
  const { apiUrl } = deps.config.billing;
  const handler = studio && createMcpHandler((ctx) => buildServer(studio, String(ctx.authInfo?.extra?.userId), apiUrl, social, connection), {
    maxRequestBodySize: MAX_MCP_BYTES,
    // The library's own messages can quote a request, so only a code is logged.
    onerror: () => deps.logger.error({ msg: 'mcp', code: 'mcp_error' }),
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
  });
  return async (c) => {
    if (!handler) return c.json({ error: 'studio_closed' }, 503);
    const token = bearerOf(c.req.header('authorization'));
    const person = token ? await deps.connectAuth.verify(token) : null;
    if (!person) {
      const where = `resource_metadata="${apiUrl}${RESOURCE_METADATA_PATH}${PATHS[connection]}"`;
      return c.json({ error: 'unauthorized' }, 401, { 'WWW-Authenticate': `Bearer ${token ? 'error="invalid_token", ' : ''}${where}` });
    }
    return handler.fetch(c.req.raw, { authInfo: { token: '', clientId: '', scopes: [], extra: { userId: person.userId } } });
  };
};
