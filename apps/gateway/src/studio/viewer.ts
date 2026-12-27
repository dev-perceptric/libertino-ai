import { APP_LOOK } from './viewerLook.js';

// The card ChatGPT and Claude show for a creation: the picture, player or progress, right in the conversation. It
// speaks the MCP Apps protocol by hand so it stays one small file with nothing to load.

export const VIEWER_URI = 'ui://libertino/creation-1.html';
export const VIEWER_MIME = 'text/html;profile=mcp-app';

const SCRIPT = `
const root = document.getElementById('root');
const ASK_AGAIN_MS = 6000;
const WORDS = { image: 'picture', video: 'video', voice: 'voice', song: 'song' };
let next = 1;
const waiting = new Map();
const items = new Map();
let creditsLeft = null;
const post = (message) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
const ask = (method, params) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); post({ id, method, params }); });
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
const fit = () => post({ method: 'ui/notifications/size-changed', params: { height: Math.ceil(root.getBoundingClientRect().height) } });
const credits = (n) => n.toLocaleString('en-US') + (n === 1 ? ' credit' : ' credits');
const button = (label, run) => { const b = el('button', 'act', label); b.type = 'button'; b.onclick = run; return b; };

const media = (item) => {
  if (item.kind === 'image') { const img = el('img'); img.src = item.url; img.alt = 'The finished picture'; img.onload = fit; return img; }
  if (item.kind === 'video') { const v = el('video'); v.src = item.url; v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.onloadedmetadata = fit; return v; }
  const a = el('audio'); a.src = item.url; a.controls = true; a.preload = 'metadata'; return a;
};

const card = (item) => {
  const box = el('figure', 'card ' + item.status);
  if (item.status === 'done') box.append(media(item));
  else if (item.status === 'working') { const wait = el('div', 'wait'); wait.append(el('i'), el('i'), el('i')); box.append(wait); }
  const foot = el('figcaption');
  const word = WORDS[item.kind];
  const says = item.status === 'working' ? 'Your ' + word + ' is being made' + (item.kind === 'video' ? '. This usually takes a few minutes.' : '.')
    : item.status === 'failed' ? (item.problem || 'This one didn’t work out.') + (item.refunded ? ' You have ' + credits(item.credits) + ' back.' : '')
    : (item.modelName || 'Made in the editor') + (item.credits ? ' · ' + credits(item.credits) : '');
  foot.append(el('span', '', says));
  if (item.status === 'done') foot.append(button('Open', () => ask('ui/open-link', { url: item.url })), button('Download', () => ask('ui/open-link', { url: item.url + '?download' })));
  box.append(foot);
  return box;
};

const draw = () => {
  const list = [...items.values()];
  root.className = list.length > 1 ? 'many' : '';
  root.replaceChildren(...list.map(card));
  if (creditsLeft !== null) root.append(el('p', 'left', credits(creditsLeft) + ' left'));
  fit();
};

const take = (result) => {
  const data = result && result.structuredContent;
  if (!data || !Array.isArray(data.creations)) return;
  for (const item of data.creations) items.set(item.id, item);
  if (typeof data.creditsLeft === 'number') creditsLeft = data.creditsLeft;
  draw();
};

const follow = async () => {
  for (const item of [...items.values()].filter((i) => i.status === 'working')) {
    try { take(await ask('tools/call', { name: 'check_creation', arguments: { id: item.id, wait: false } })); } catch { /* the next round asks again */ }
  }
  setTimeout(follow, ASK_AGAIN_MS);
};

const dress = (context) => { if (context && context.theme) document.documentElement.dataset.theme = context.theme; };
addEventListener('message', (event) => {
  if (event.source !== parent) return;
  const message = event.data;
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.method === undefined && waiting.has(message.id)) {
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(message.error); else resolve(message.result);
  } else if (message.method === 'ui/notifications/tool-result') take(message.params);
  else if (message.method === 'ui/notifications/host-context-changed') dress(message.params);
  else if (message.method === 'ui/resource-teardown' || message.method === 'ping') post({ id: message.id, result: {} });
});
ask('ui/initialize', { appInfo: { name: 'libertino', version: '1.0.0' }, appCapabilities: {}, protocolVersion: '2026-01-26' }).then((answer) => {
  dress(answer && answer.hostContext);
  post({ method: 'ui/notifications/initialized', params: {} });
  setTimeout(follow, ASK_AGAIN_MS);
});
`;

export const VIEWER_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Libertino</title><style>${APP_LOOK}</style></head><body><main id="root"></main><script>${SCRIPT}</script></body></html>`;
