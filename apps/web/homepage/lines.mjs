// Decides where a line may end. The browser evens lines out by length only, so it happily writes "creative / work" or
// "one photo becomes a / whole photoshoot". Words that belong together get a space here that a line can't break on.
import tools from '../content/blog-tools.json' with { type: 'json' };
import models from './models.json' with { type: 'json' };

const HELD = '\u00a0';
// Held words may not grow longer than this, or they would leave big gaps or stick out on a phone.
const LONGEST = 19;
// Pairs that read as one thing. Names of tools and models are added below, and so are numbers with what they count.
const PAIRS = `
creative work|creative platforms|creative generators|ad creative|social media|social pages|social posts|social posting|social video|social accounts|real estate|estate agents|
small business|small businesses|small bakery|small boat|small month|own shop|own words|own page|own plan|own idea|whole photoshoot|whole story|full song|full track|full month|full budget|full budgets|
finished clip|finished thing|finished file|matching set|short video|short videos|short clips|short ad|birthday video|birthday cakes|birthday song|bedtime story|happy little video|
menu photo|product photo|product photos|product picture|product photography|product video|photo studio|photo plans|photo edits|vector art|vector file|soft music|with sound|with vocals|with music|
video ad|UGC ad|UGC video|UGC-style ads|music video|avatar video|explainer video|training video|
video editor|video generators|image generators|image generator|song generators|voice generators|ad generators|content tools|marketing tools|photography tools|animated photo|coffee ad|drink ad|paid ads|
monthly plan|monthly plans|monthly billing|monthly bill|monthly credits|yearly prices|free plan|free credits|free use|free options|each plan|each version|each month|which plan|which one|which ones|what each|each one|per clip|per song|per second|per minute|per picture|per vector|per product|per finished|per usable|per connected|per channel|
credit rules|commercial use|commercial rights|song rights|song length|clip length|compute units|developer rates|public rankings|smallest top-up|break-even point|lip-sync|client accounts|media costs|posting schedule|
separate tools|separate tool|subscription price|firm limits|secret link|other apps|other things|other networks|more networks|US dollars|MCP server|MCP servers|YouTube channel|API rate|free test|right away|right there|right here|right in your chat|right song|
at a time|one by one|side by side|scene by scene|from beginning to end|pay as you go|pay per use|pay for what you make|going to make|like to make|like to know|like to have|you need|you like|you’d like|you use|you want|you make|you keep|you work|you get|you start|you can|you see|you’ll have|we keep|we don’t|don’t allow|don’t expire|doesn’t expire|never expire|never expires|costs nothing|come out|comes out|works out|worked out|looks like|starts at|start at|starts free|out of the box|work period|the right voice|what you want|what you make|we’ll help you|everything you need|something lovely|six more networks|one a minute|talking presenter|different place|all day|day into night|day or night|shall I go ahead|whenever you like|if you have one|to know more|before you say yes|you say yes|one balance|one place|one cent|one person|one bill|one table|a time that suits you|suits you|photo you took|a bit slower|more ready|ready to post|have in mind|comes to life|come to life|come alive|take care of|happy with it|time to enjoy
`.replaceAll('\n', '').split('|').filter(Boolean);
const NEXT_TO_NOUN = new Set('a an the your our my its their this that these no every each any'.split(' '));
const SMALL = new Set('of to in on at for by from with as per vs into about until than up'.split(' '));
const COUNTS = /^([$€]?\d[\d.,]*(K|\+|%)?|\d+-[a-z]+|two|three|four|five|six|seven|eight|nine|ten|few|several|many)$/i;
const JOINS = new Set('and or &amp; but'.split(' '));

const NAMES = [...Object.values(models).filter(Array.isArray).flat().flatMap((m) => [m.name, m.maker]), ...Object.values(tools).flatMap((tool) => [tool.name, ...(tool.also ?? [])])].filter((name) => name.includes(' ') && name !== 'Black Forest Labs');

const bare = (word) => word.toLowerCase().replace(/^[“"‘'(]+|[”"’').,:;?!]+$/g, '').replace(/['’]s$/, '');
const phrases = new Map();
for (const phrase of [...new Set([...NAMES, ...PAIRS])].sort((a, b) => b.length - a.length)) {
  const words = phrase.split(' ').map(bare);
  phrases.set(words[0], [...(phrases.get(words[0]) ?? []), words]);
}
const ends = (word) => /[.,:;?!…)”]$/.test(word);
const long = (word) => word.replace(/&\w+;/g, '-').length;

/** The same words, with the ones that belong together held on one line. `all` also holds "and" and "or" to what follows. Text that already holds words stays as it is. */
export const hold = (text, { all = true, last = true, longest = LONGEST } = {}) => {
  const words = text.trim().split(/[ \n]+/);
  if (words.length < 2 || text.includes(HELD)) return text;
  const held = Array(words.length - 1).fill(false), low = words.map(bare);
  // Holds words i to j together, unless that makes too long a run.
  const join = (i, j = i + 1) => {
    let from = i, to = j;
    while (from > 0 && held[from - 1]) from--;
    while (to < words.length - 1 && held[to]) to++;
    if (words.slice(from, to + 1).reduce((sum, word) => sum + long(word) + 1, -1) <= longest) held.fill(true, i, j);
  };
  words.forEach((_, i) => {
    const found = (phrases.get(low[i]) ?? []).find((phrase) => phrase.every((word, k) => low[i + k] === word && (k === phrase.length - 1 || !ends(words[i + k]))));
    if (found) join(i, i + found.length - 1);
  });
  const each = (fits) => { for (let i = words.length - 2; i >= 0; i--) if (!held[i] && !ends(words[i]) && fits(i)) join(i); };
  each((i) => COUNTS.test(words[i]) && /^[a-zA-Z]/.test(words[i + 1]) && !SMALL.has(low[i + 1]) && !JOINS.has(low[i + 1])); // 30 seconds, a 5-second video
  each((i) => low[i] === 'ai');
  each((i) => /^[A-Z]/.test(words[i]) && /^[vV]?\d[\d.]*\W*$/.test(words[i + 1])); // Kling 4.0, December 27
  words.forEach((word, i) => { if (/^\d{1,2},$/.test(word) && /^20\d\d/.test(words[i + 1] ?? '')) join(i); }); // December 27, 2026
  each((i) => NEXT_TO_NOUN.has(low[i]));
  // A single word on the last line looks lost.
  if (last && words.length > 3 && !/[.,:?!]$/.test(words.at(-2))) join(words.length - 2);
  each((i) => SMALL.has(low[i]));
  if (all) each((i) => JOINS.has(low[i]));
  const start = /^\s*/.exec(text)[0], end = /\s*$/.exec(text)[0];
  return start + words.map((word, i) => word + (i < held.length ? (held[i] ? HELD : ' ') : '')).join('') + end;
};

const HEADING = /^(h[1-6]|summary|caption|th|b)$/;
const BLOCK = /^(h[1-6]|p|li|td|th|div|figcaption|summary|small|button|caption|blockquote|dd|dt)$/;
const LEAVE = new Set(['script', 'style', 'pre', 'code', 'svg', 'textarea', 'title']);
// Pay-as-You-Go and 5-second also stay in one piece. Only where words flow: in a flex row the span would become a column.
const FLOWS = /^(p|h[1-4]|td|th|blockquote)$/;
const hyphens = (text) => text.replace(/(?<![\w-])[\w$]+(?:-\w+(?:\.\d+)*)+(?![\w-]|\.\d)/g, (word) => (word.length <= LONGEST ? `<span class="nowrap">${word}</span>` : word));
// "Suno Pricing: Songs per Plan" moves to a new line after the colon before it breaks anywhere else.
const parts = (text) => {
  const list = text.split(/(?<=[:?!]) /);
  return list.length === 2 && list.every((part) => /[ \u00a0]/.test(part)) ? list.map((part) => `<span class="part">${part}</span>`).join(' ') : text;
};

/** Goes over finished HTML and holds the words in its text together. Tags and their attributes stay as they are. */
export const settle = (html) => {
  const bits = html.split(/(<!--[\s\S]*?-->|<[^>]+>)/), open = [];
  return bits.map((bit, i) => {
    if (i % 2) {
      const tag = /^<(\/?)([a-z0-9]+)/i.exec(bit);
      if (!tag || bit.endsWith('/>') || /^(br|img|input|meta|link|path|i)$/.test(tag[2])) return bit;
      if (!tag[1]) open.push(tag[2]);
      else { const at = open.lastIndexOf(tag[2]); if (at >= 0) open.length = at; }
      return bit;
    }
    if (!bit.trim() || open.some((tag) => LEAVE.has(tag))) return bit;
    const block = open.findLast((tag) => BLOCK.test(tag)) ?? '', closing = /^<\/([a-z0-9]+)/.exec(bits[i + 1] ?? '')?.[1];
    const kept = hold(bit, { all: HEADING.test(open.at(-1) ?? ''), last: Boolean(closing && (BLOCK.test(closing) || closing === 'span')) });
    const words = FLOWS.test(block) || (block === 'li' && open.includes('article')) ? hyphens(kept) : kept;
    return /^h[1-3]$/.test(block) && open.at(-1) === block && /^<h/.test(bits[i - 1] ?? '') && closing === block ? parts(words) : words;
  }).join('');
};
