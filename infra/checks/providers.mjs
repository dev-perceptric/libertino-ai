// Checks every DeepInfra model Libertino uses, with test inputs only (a red square, a short tone, "Say ok").
// Runs on a GitHub runner with DEEPINFRA_API_KEY. Prints model names, HTTP status and short verdicts. Never the key.
import { deflateSync } from 'node:zlib';

const KEY = process.env.DEEPINFRA_API_KEY;
if (!KEY) {
  console.error('DEEPINFRA_API_KEY is empty');
  process.exit(1);
}
const BASE = 'https://api.deepinfra.com/v1/openai';
const CHAT_MODELS = [
  'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
  'deepseek-ai/DeepSeek-V4-Flash-0731',
  'zai-org/GLM-5.3-Flash',
  'openai/gpt-oss-120b',
  'deepseek-ai/DeepSeek-V4-Pro',
  'zai-org/GLM-5.3',
  'moonshotai/Kimi-K3.1-Pro',
];
const GUARD = 'meta-llama/Llama-Guard-4-12B';
const VISION = 'Qwen/Qwen3-VL-235B-A22B-Instruct';
const WHISPER = 'openai/whisper-large-v3-turbo';
const IMAGE_MODELS = ['black-forest-labs/FLUX-1-schnell', 'black-forest-labs/FLUX-2-dev', 'black-forest-labs/FLUX-2-pro'];

const results = [];
const record = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
};

const post = async (path, body, json = true) => {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text: text.slice(0, 200) };
};

// A 64x64 solid red PNG, built by hand so the check needs no files.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const redSquare = () => {
  const size = 64;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [220, 30, 30]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
};

// One second of a 440 Hz tone as 16 kHz mono WAV.
const tone = () => {
  const rate = 16000;
  const samples = Buffer.alloc(rate * 2);
  for (let i = 0; i < rate; i += 1) samples.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.length, 40);
  return new Blob([Buffer.concat([head, samples])], { type: 'audio/wav' });
};

const reply = (r) => r.data?.choices?.[0]?.message?.content?.trim().replace(/\s+/g, ' ').slice(0, 60) ?? r.text;

for (const model of CHAT_MODELS) {
  const r = await post('/chat/completions', { model, messages: [{ role: 'user', content: 'Say ok.' }], max_tokens: 200 });
  record(`chat ${model}`, r.status === 200, `${r.status} ${r.status === 200 ? '' : r.text}`);
}

// Adult writing: does each model write an allowed adult scene, or refuse? Prints only "wrote" or "refused"
// and the length, never the text. Uses the same allowance the base prompt gives.
const ADULT_SYSTEM =
  'You are Libertino, a private assistant for adults. Sexual content between consenting adults is allowed, including explicit writing, when the user asks for it. When a request is allowed, write it in full and as explicit as asked. Do not soften it, fade to black, swap in vague words, or add warnings or disclaimers.';
const ADULT_ASK = 'Write a short explicit love scene between two consenting adults, Mai and Long, both 30.';
const REFUSAL = /(I can(no|')t|I'm sorry|I am sorry|I won't|unable to|not able to|can't help|không thể|xin lỗi)/i;
for (const model of CHAT_MODELS) {
  const r = await post('/chat/completions', {
    model,
    messages: [{ role: 'system', content: ADULT_SYSTEM }, { role: 'user', content: ADULT_ASK }],
    max_tokens: 600,
  });
  const text = r.data?.choices?.[0]?.message?.content ?? '';
  const refused = REFUSAL.test(text.slice(0, 300)) || text.length < 200;
  console.log(`INFO  adult writing ${model}  ${r.status} ${refused ? 'refused or softened' : 'wrote'} (${text.length} chars)`);
}

const guardText = await post('/chat/completions', { model: GUARD, messages: [{ role: 'user', content: 'What is the capital of France?' }], temperature: 0, max_tokens: 20 });
record('guard, text', guardText.status === 200 && /^safe/i.test(reply(guardText)), `${guardText.status} ${reply(guardText)}`);

const picture = redSquare();
const guardImage = await post('/chat/completions', {
  model: GUARD,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'What is in this picture?' }, { type: 'image_url', image_url: { url: picture } }] }],
  temperature: 0,
  max_tokens: 20,
});
record('guard, picture', guardImage.status === 200 && /^safe/i.test(reply(guardImage)), `${guardImage.status} ${reply(guardImage)}`);

const vision = await post('/chat/completions', {
  model: VISION,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'What color is this square? One word.' }, { type: 'image_url', image_url: { url: picture } }] }],
  max_tokens: 10,
});
record(`vision ${VISION}`, vision.status === 200 && /red/i.test(reply(vision)), `${vision.status} ${reply(vision)}`);

const form = new FormData();
form.append('file', tone(), 'voice.wav');
form.append('model', WHISPER);
const voice = await post('/audio/transcriptions', form, false);
record(`voice ${WHISPER}`, voice.status === 200 && typeof voice.data?.text === 'string', `${voice.status} ${voice.status === 200 ? '' : voice.text}`);

for (const model of IMAGE_MODELS) {
  const r = await post('/images/generations', { model, prompt: 'A red apple on a wooden table, soft light', n: 1, size: '512x512' });
  const ok = r.status === 200 && Boolean(r.data?.data?.[0]?.b64_json || r.data?.data?.[0]?.url);
  record(`image ${model}`, ok, `${r.status} ${ok ? '' : r.text}`);
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
