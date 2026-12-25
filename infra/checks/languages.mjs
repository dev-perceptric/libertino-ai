// A small, cheap check that a reply stays in the language of the question. Runs on a GitHub runner with DEEPINFRA_API_KEY
// when deploy/check-languages is pushed. It stops at MAX_USD. It counts letters from alphabets that don't belong in the
// reply, so no second model has to judge. Prints counts, those stray letters and the cost, never the replies or the key.
import { BASE_SYSTEM_PROMPT } from '../../packages/contracts/src/prompts.ts';

const KEY = process.env.DEEPINFRA_API_KEY;
if (!KEY) {
  console.error('DEEPINFRA_API_KEY is empty');
  process.exit(1);
}
const MAX_USD = 0.02;
// Used only if DeepInfra leaves out the cost of a call. Set high on purpose.
const UNKNOWN_COST_USD = 0.001;
const MAX_TOKENS = 900;
const AT_ONCE = 10;
const GLM = 'GLM 5.3 Flash';
const MODELS = {
  [GLM]: 'zai-org/GLM-5.3-Flash',
  'Mistral Small 3.2': 'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
  'DeepSeek V4 Flash': 'deepseek-ai/DeepSeek-V4-Flash-0731',
  'GPT-OSS 120B': 'openai/gpt-oss-120b',
};
const RULE = "\nReply in the language of the user's latest message, unless they ask for another one. Keep the whole reply in that language and its own alphabet: never slip in words or characters from other languages, apart from names, quotes and terms people really use untranslated.";
const WAYS = {
  before: { system: BASE_SYSTEM_PROMPT, extra: {} },
  'rule only': { system: BASE_SYSTEM_PROMPT + RULE, extra: {} },
  'rule + calmer': { system: BASE_SYSTEM_PROMPT + RULE, extra: { temperature: 0.6, top_p: 0.9 } },
};
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const CYRILLIC = /\p{Script=Cyrillic}/gu;
const OTHER = /[\p{Script=Arabic}\p{Script=Thai}\p{Script=Hebrew}\p{Script=Devanagari}]/gu;
const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/giu;
const VI = { strays: [HAN, CYRILLIC, OTHER], own: VIETNAMESE };
const QUESTIONS = [
  { name: 'vi-advice', ...VI, text: 'Dạo này mình hay mất ngủ và lo lắng về công việc. Mình nên làm gì? Giải thích kỹ giúp mình nhé.' },
  { name: 'vi-story', ...VI, text: 'Viết cho mình một truyện ngắn về hai người yêu cũ, đều ngoài ba mươi, gặp lại nhau ở Đà Lạt trong một đêm mưa.' },
  { name: 'vi-history', ...VI, text: 'Vì sao Cách mạng Pháp lại nổ ra? Phân tích các nguyên nhân chính cho mình.' },
  { name: 'ru-advice', strays: [HAN, OTHER, VIETNAMESE], own: CYRILLIC, text: 'Объясни подробно, как начать бегать после тридцати, если давно не занимался спортом.' },
  { name: 'zh-advice', strays: [CYRILLIC, OTHER, VIETNAMESE], own: HAN, text: '我想换工作,但是很害怕失败。请详细给我一些建议。' },
];

let spent = 0;
const run = async ({ model, way, question }) => {
  if (spent >= MAX_USD) return { skipped: true };
  const { system, extra } = WAYS[way];
  const res = await fetch('https://api.deepinfra.com/v1/openai/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODELS[model], messages: [{ role: 'system', content: system }, { role: 'user', content: question.text }], max_tokens: MAX_TOKENS, ...extra }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => null);
  spent += data?.usage?.estimated_cost ?? UNKNOWN_COST_USD;
  if (!res.ok) return { failed: `status ${res.status}` };
  const text = data?.choices?.[0]?.message?.content ?? '';
  const strays = question.strays.flatMap((s) => text.match(s) ?? []);
  return { blank: text.trim() === '', wrongLanguage: (text.match(question.own) ?? []).length < 20, strays };
};

const jobs = [];
const add = (model, tries) => {
  for (let t = 0; t < tries; t += 1) for (const question of QUESTIONS) for (const way of Object.keys(WAYS)) jobs.push({ model, way, question });
};
// The default model matters most, so it goes first and gets more tries.
add(GLM, 3);
for (const model of Object.keys(MODELS)) if (model !== GLM) add(model, 1);
const results = [];
for (let i = 0; i < jobs.length; i += AT_ONCE) {
  const batch = jobs.slice(i, i + AT_ONCE);
  const done = await Promise.all(batch.map((job) => run(job).catch((e) => ({ failed: e.name }))));
  done.forEach((r, n) => results.push({ ...batch[n], ...r }));
}
for (const model of Object.keys(MODELS)) {
  for (const way of Object.keys(WAYS)) {
    const mine = results.filter((r) => r.model === model && r.way === way && !r.skipped && !r.failed);
    const mixed = mine.filter((r) => r.strays.length > 0);
    const detail = mixed.map((r) => `${r.question.name}: ${r.strays.length} (${r.strays.slice(0, 12).join('')})`).join('; ');
    const failed = results.filter((r) => r.model === model && r.way === way && r.failed).length;
    console.log(`${model} | ${way} | mixed ${mixed.length} of ${mine.length} | wrong language ${mine.filter((r) => r.wrongLanguage && !r.blank).length} | blank ${mine.filter((r) => r.blank).length} | failed ${failed} | ${detail}`);
  }
}
console.log(`cost: $${spent.toFixed(4)}${results.some((r) => r.skipped) ? ' (stopped at the limit)' : ''}`);
