// Fetches every model the studio can use from OpenRouter, adds the ones from fal, and writes models.json, which the homepage lists. Run: node homepage/models.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = 'https://openrouter.ai/api/v1';
const get = async (path) => {
  const res = await fetch(API + path);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return (await res.json()).data;
};

// OpenRouter writes some makers in more than one way.
const MAKERS = { 'ByteDance Seed': 'ByteDance', 'Microsoft AI': 'Microsoft', SpaceXSI: 'xAI', TBC: 'The Biological Computing Co.', hexgrad: 'Hexgrad' };
const tidy = (m) => {
  const [maker, ...rest] = m.name.split(': ');
  // "Nano Banana 2 (Gemini 3.1 Flash Image)" is one model with two names. People know the first.
  const name = rest.join(': ').replace(/ \((?:Gemini|free|batch)[^)]*\)/g, '').replace(/^MiniMax /, '');
  return { name, maker: MAKERS[maker] ?? maker };
};

const top = (sizes = []) => ['4K', '2K', '1080p', '768p', '720p', '480p'].find((s) => sizes?.includes(s));
const VIDEO_JOBS = [[/upscale/, 'Sharpens and enlarges videos'], [/video-edit|aleph/, 'Edits videos from your words'], [/avatar/, 'Turns a photo into a talking presenter']];
const videoFacts = (m) => {
  const job = VIDEO_JOBS.find(([id]) => id.test(m.id));
  if (job) return job[1];
  const longest = Math.max(...(m.supported_durations ?? [0])), size = top(m.supported_resolutions);
  return [longest > 0 && `Up to ${longest} seconds`, size, m.generate_audio && 'with sound'].filter(Boolean).join(', ');
};
const imageFacts = (m) => {
  if (/remove-background/.test(m.id)) return 'Removes backgrounds';
  if (/panorama/.test(m.id)) return '360-degree panoramas';
  if (/vector/.test(m.id)) return 'Vector art you can scale';
  if (/k3-edit/.test(m.id)) return 'Edits pictures';
  return m.architecture.input_modalities.includes('image') ? 'Makes and edits pictures' : 'Makes pictures';
};
const voiceFacts = (m) => {
  const voices = m.supported_voices?.length ?? 0;
  return voices > 1 ? `${voices} voices to choose from` : 'Reads your script aloud';
};
const musicFacts = (m) => (/clip/.test(m.id) ? 'Clips of 30 seconds' : 'Full-length songs');

// Batch, free and preview copies of a model are the same model, so each name is listed once.
const list = (models, facts) => {
  const seen = new Set();
  return models
    .filter((m) => !/:(batch|free)$|^openrouter\//.test(m.id))
    .map((m) => ({ ...tidy(m), facts: facts(m), id: m.id }))
    .filter(({ name, maker }) => !seen.has(maker + name) && seen.add(maker + name));
};

// Models the studio gets from fal (apps/gateway/src/studio/fal.ts).
const FROM_FAL = [
  { name: 'H3 Max Turbo', maker: 'MiniMax', facts: 'Up to 15 seconds, 1080p, with sound', id: 'fal/h3-max-turbo' },
  { name: 'Kling 4.0', maker: 'Kling', facts: 'Up to 30 seconds, 1080p, with sound', id: 'fal/kling-4' },
  { name: 'HeyGen Video Agent', maker: 'HeyGen', facts: 'Plans and presents a video for you', id: 'fal/heygen-video-agent' },
];

const kind = (output) => get(`/models?output_modalities=${output}`);
const [video, image, speech, audio, transcription] = await Promise.all([get('/videos/models'), kind('image'), kind('speech'), kind('audio'), kind('transcription')]);
const isMusic = (m) => /lyria/.test(m.id);
const models = {
  checked: new Date().toISOString().slice(0, 10),
  video: [...list(video, videoFacts), ...FROM_FAL],
  picture: list(image, imageFacts),
  voice: list([...speech, ...audio.filter((m) => !isMusic(m))], voiceFacts),
  music: list(audio.filter(isMusic), musicFacts),
  caption: list(transcription, () => ''),
};
const rows = (all) => all.map((m) => `    ${JSON.stringify(m)}`).join(',\n');
const { checked, ...kinds } = models;
writeFileSync(
  fileURLToPath(new URL('models.json', import.meta.url)),
  `{\n  "checked": "${checked}",\n${Object.entries(kinds).map(([k, all]) => `  "${k}": [\n${rows(all)}\n  ]`).join(',\n')}\n}\n`,
);
for (const [k, all] of Object.entries(kinds)) console.log(k, all.length);
