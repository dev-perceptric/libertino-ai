// Turns content.mjs into the homepage's HTML. build.mjs writes it to public/home.html.
import { readFileSync } from 'node:fs';
import * as C from './content.mjs';
import { hold, settle } from './lines.mjs';
import { pixel } from './pixels.mjs';

const css = () => readFileSync(new URL('page.css', import.meta.url), 'utf8').trim();
const each = (list, draw) => list.map(draw).join('\n');
const icon = (name) => pixel(name, 2);
const go = (href, label, cls = '', extra = '') => `<a href="${href}" class="btn${cls && ` ${cls}`}"${extra}>${label}${pixel('next', 2, 'go')}</a>`;
const SIGN_UP = '/studio';
const scene = (name, w = 176, h = 164, alt = '') => `<canvas data-scene="${name}" width="${w}" height="${h}"${alt ? ` role="img" aria-label="${alt}"` : ' aria-hidden="true"'}></canvas>`;
const marked = (mark, list) => `<ul>${list.map((t) => `<li>${pixel(mark, 2)}${t}</li>`).join('')}</ul>`;
// The name is always written next to the logo, so the logo itself stays quiet for screen readers.
const logo = (id, lazy = true) => `<img class="logo" src="/logos/${id}.${id === 'resemble-ai' ? 'png' : 'svg'}" alt="" width="28" height="28"${lazy ? ' loading="lazy"' : ''}>`;
const logoFor = (name, lazy) => logo(C.logoOf(C.modelNamed(name)), lazy);
const count = (n) => n.toLocaleString('en-US');

// A tune on a grid: which of the six notes sounds at each of the sixteen beats, and what plays with it.
const TUNE = [[4], [], [3, 0], [], [2], [1], [3, 0], [5], [4], [], [2, 0], [3], [1], [], [2, 0], [5, 3]];
const beats = () => `<div class="card beats"><div class="grid" aria-hidden="true">${[5, 4, 3, 2, 1, 0].map((note) => TUNE.map((on, i) => `<i${on.includes(note) ? ` class="n${note}" style="--at:${i}"` : ''}></i>`).join('')).join('')}</div><p>“A sunny little tune for a picnic video”</p></div>`;
const wave = (n) => Array.from({ length: n }, (_, i) => `<i style="--h:${Math.round(18 + 78 * Math.abs(Math.sin(i * 0.9) * Math.sin(i * 0.31 + 0.6)))}%;--d:${(-((i * 7) % 11) / 10).toFixed(1)}s"></i>`).join('');

const SCENES = {
  photos: `<div class="shoot">${[['photo', 'In a studio'], ['beach', 'At the beach'], ['city', 'In the city'], ['forest', 'In the forest']].map(([name, label]) => `<figure>${scene(name, 132, 100)}<figcaption>${label}</figcaption></figure>`).join('')}</div>`,
  clip: `<div class="card shot">${scene('perfume', 176, 112)}<div class="play" aria-hidden="true">${pixel('next', 2)}<span><i></i></span></div><p>“Rose petals falling past the bottle in the morning sun”</p></div>`,
  voices: `<div class="card voices"><p>“Good morning, and welcome. We’re so glad you’re here.”</p><div class="wave" aria-hidden="true">${wave(44)}</div><ul>${['Warm', 'Calm', 'Playful', 'Serious'].map((v, i) => `<li${i ? '' : ' class="on"'}>${v}</li>`).join('')}</ul></div>`,
  beats: beats(),
  post: `<div class="card shot post">${scene('cake', 176, 96)}<p>“Fresh from the oven this Saturday. Come and say hello!”</p><ul>${C.NETWORKS.map(([name, id]) => `<li>${logo(id)}<span class="sr">${name}</span></li>`).join('')}</ul><div class="when"><b>Saturday, 9:00 AM</b><span>Waiting for your yes</span></div></div>`,
  editor: `<div class="card shot editor">${scene('film', 176, 96)}<div class="tracks" aria-hidden="true"><div>${[['video', 3], ['whale', 2], ['rocket', 3]].map(([name, wide]) => `<span style="flex:${wide}">${scene(name, 88, 34)}</span>`).join('')}</div><div class="said">${wave(56)}</div><div class="tune"><span>Soft piano</span></div><div class="words-on"><span>A long time ago,</span><span>a small boat</span><span>set off for home.</span></div><i class="head"></i></div><p>“Join these three, read my story over them, and add captions”</p></div>`,
  evening: `<div class="card shot">${scene('evening', 176, 112)}<p>“Make it evening, and turn on the lights”</p></div>`,
};
const row = (r) => `<article class="row reveal" id="${r.id}">
<div class="words"><h3>${r.title}</h3><p>${r.text}</p>${marked('check', r.points)}${r.guide ? `<p class="guide"><a href="${r.guide[0]}">${r.guide[1]}</a></p>` : ''}</div>
<div class="scene ${r.hue}" data-field="${r.hue}">${r.scene ? SCENES[r.scene] : `<div class="card stage" data-figure="${r.figure}"></div>`}</div>
</article>`;

const strip = [0, 1].map((copy) => `<ul${copy ? ' aria-hidden="true"' : ''}>${C.FAMOUS.map((name) => `<li>${logoFor(name, false)}${name}</li>`).join('')}</ul>`).join('');

// These cards get very narrow on a tablet, so only short runs of words are held.
const narrow = (text) => hold(text, { all: false, longest: 13 });
const sample = (s, i) => `<div class="sample" role="tabpanel" id="say-${s.id}" aria-labelledby="tab-${s.id}"${i ? ' hidden' : ''}>
<div class="ask-card"><span>You ask</span><p>${narrow(s.ask)}</p></div>
<div class="ask-card"><span>Then you say</span><p>${narrow(s.then)}</p></div>
<figure class="made">${scene(s.scene, 184, 138)}<figcaption>${logoFor(s.with)}<b>${s.made}</b><span>${s.with}, ${s.credits} credits${s.id === 'story' ? ' each' : ''}</span></figcaption></figure>
</div>`;

// The long list of models goes in after the lines are settled: a name may break anywhere in its narrow column.
const model = (kind) => ({ name, maker, facts }) => `<li data-kind="${kind}" data-maker="${C.slug(maker)}">${logo(C.logoOf({ name, maker }))}<b>${name}</b><span>${maker}</span>${facts ? `<small>${hold(facts)}</small>` : ''}</li>`;
// Two bills side by side: a plan at every company, and a small month here.
const money = (n) => `$${n.toFixed(2)}`;
const month = C.MONTH.map(([n, what, label]) => { const [, name, credits] = C.PRICES.find((p) => p[0] === what); return { label, name, dollars: (n * credits) / 100 }; });
const sum = (list) => list.reduce((a, b) => a + b, 0);
const line = (mark, label, note, dollars) => `<li>${mark}<span>${label}${note ? `<small>${note}</small>` : ''}</span><b>${money(dollars)}</b></li>`;
const bills = () => `<div class="bills">
<div class="bill-card"><h3>A plan at each company</h3><ul>${C.PLANS.map(([name, id, dollars]) => line(logo(id), name, '', dollars)).join('')}</ul><p class="sum"><span>Every month</span><b>$${Math.round(sum(C.PLANS.map((p) => p[2])))}</b></p></div>
<div class="bill-card ours"><h3>A small month with Libertino</h3><ul>${month.map((m) => line(logoFor(m.name), m.label, m.name, m.dollars)).join('')}</ul><p>You’d add $10, use this much of it, and keep the rest for whenever you like. All ${C.TOTAL} models are included, and a month when you make nothing costs nothing.</p><p class="sum"><span>That month</span><b>${money(sum(month.map((m) => m.dollars)))}</b></p></div>
</div>
<p class="fine">Prices are for monthly billing in US dollars, from each company’s website on ${new Date(C.PLANS_CHECKED).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })}. Each plan has its own allowance, and some include other things, such as a chatbot. If you use one tool all day, its own plan may suit you better.</p>`;
const FANS = ['fan', 'fist', 'flame', 'fist', 'fan', 'flame', 'fist'];

const tier = (t) => `<div class="tier ${t.id}"><h3>${t.name}</h3><p class="for">${t.about}</p><p class="price">$${t.dollars}<span> a month</span></p>${go(t.dollars ? `${SIGN_UP}/social` : SIGN_UP, t.dollars ? `Choose ${t.name}` : 'Start with Basic', t.id === 'creator' ? 'dark' : '')}${marked('check', t.points)}</div>`;

// The blog shares these. There, the homepage's sections are on another page, so home is "/".
const bar = (home) => `<header class="bar">
<a href="/" class="name">${pixel('mark', 2)}Libertino</a>
<nav aria-label="Main"><a href="${home}#features">What you can make</a><a href="${home}#models">Models</a><a href="${home}#chat">In your chat</a><a href="${home}#examples">Examples</a><a href="${home}#how">How it works</a><a href="${home}#pricing">Pricing</a><a href="${home}#questions">Questions</a><a href="/blog">Blog</a></nav>
<a href="/login?to=studio" class="in">Log in</a><a href="${SIGN_UP}" class="start">Start creating</a>
</header>`;
const footer = (home) => `<footer>
<div class="cols">
<nav aria-label="Product"><h3>Product</h3><a href="${home}#features">What you can make</a><a href="${home}#models">Models</a><a href="${home}#pricing">Pricing</a><a href="/login?to=studio">Log in</a></nav>
<nav aria-label="Learn"><h3>Learn</h3><a href="${home}#how">How it works</a><a href="${home}#chat">In your chat</a><a href="${home}#examples">Examples</a><a href="${home}#questions">Questions</a><a href="/blog">Blog</a></nav>
<nav aria-label="Company"><h3>Company</h3><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/rules">Rules</a><a href="/support">Support</a><a href="mailto:support@libertino.chat">support@libertino.chat</a></nav>
</div>
<div class="small">
<p>Run by Perceptric LLC. For adults 18 and over.</p>
</div>
<div class="sign" aria-hidden="true">${pixel('rooster', 5, 'perch')}<b>Libertino</b></div>
</footer>`;

export const render = () => settle(`<!doctype html>
<!-- Built by homepage/build.mjs. Change the files in homepage/, not this one. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Libertino: Finished Videos, Images, Voices and Songs from Your AI Chat</title>
<meta name="description" content="Just tell ChatGPT, Claude, Grok Bot or Codex what you want and get the finished video, image, voice or song. ${C.TOTAL} AI models, a video editor, and you only pay for what you make.">
<meta name="theme-color" content="#fbfaf6">
<link rel="icon" href="/icon.svg?v=2">
<link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<script src="/home.js" defer></script>
<style>
${css()}
</style>
</head>
<body>
${bar('')}

<main>
<div class="hero">
<div class="blocks" aria-hidden="true"><i class="b1"></i><i class="b2"></i><i class="b3"></i><i class="b4"></i><i class="b5"></i><i class="b6"></i><i class="b7"></i></div>
<button type="button" class="bird" data-bird aria-label="Rooster">${pixel('rooster', 4)}</button>
<div class="air" aria-hidden="true">${pixel('balloon', 4)}</div>
<div class="tower" aria-hidden="true">${pixel('tower', 4)}</div>
<h1><span class="sr">Just tell ChatGPT, Claude, Grok Bot or Codex what you want and get the finished video, image, voice or song.</span><span aria-hidden="true"><span class="tell">Just tell <span class="who" data-who>${C.CHATS.map(([name, id], i) => `<b${i ? '' : ' class="on"'}>${logo(id, false)}${name}</b>`).join('')}</span></span><span class="tell">what you want and get the finished video, image, voice or song.</span></span></h1>
<p class="lead">Access 200+ AI models for creative work without leaving the conversation.</p>
<a href="${SIGN_UP}" class="ask" aria-label="Describe what you’d like to make"><b data-typed='${JSON.stringify(C.PROMPTS)}'>${C.PROMPTS[0]}</b><i>${pixel('up', 2)}</i></a>
<p class="note">You can start with $5, and you only pay for what you make.</p>
</div>

<div class="strip" aria-label="Some of the models you can use"><div class="run">${strip}</div></div>

<section class="moods" data-tabs data-scroll>
<div class="pin">
<div class="feel">
<h2>Today I’m making</h2>
<div role="tablist" aria-label="Things you can make">${C.MAKING.map(([word, id], i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="mood-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${word}</button>`).join('')}</div>
</div>
<div class="faces">${C.MAKING.map(([, id, story, say], i) => `<div class="face" role="tabpanel" id="mood-${id}" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}>
<span class="photo">${scene(id)}</span>
<div><p>${story}</p><a href="${SIGN_UP}">“${say}”${pixel('next', 2)}</a></div>
</div>`).join('')}</div>
</div>
</section>

<section id="features">
<h2 class="big">Everything you need <br>to make something lovely</h2>
<div class="rows">
<nav class="index" aria-label="Features">${C.ROWS.map((r) => `<a href="#${r.id}">${r.nav}${pixel('next', 2)}</a>`).join('')}</nav>
<div>
${each(C.ROWS, row)}
</div>
</div>
</section>

<section id="models">
<div class="top"><h2>${C.TOTAL} models, all in one place</h2><p>You can use any of them with the same credits, and we’ll help you pick.</p></div>
<div class="makers" role="group" aria-label="Maker" data-makers>${C.MAKERS.map((m) => `<button type="button" data-maker="${C.slug(m)}" aria-pressed="false">${logo(C.slug(m))}<span>${m}</span></button>`).join('')}</div>
<div class="library" data-library>
<div class="shelf">
<div class="kinds" role="group" aria-label="Kind of model">${C.KINDS.map(([kind, label, about]) => `<button type="button" data-kind="${kind}" aria-pressed="false"><b>${label}<i>${C.MODELS[kind].length}</i></b><span>${about}</span></button>`).join('')}<button type="button" data-kind="all" aria-pressed="true"><b>Everything<i>${C.TOTAL}</i></b></button></div>
<label class="find">${icon('search')}<span class="sr">Find a model</span><input type="search" placeholder="Find a model or maker" autocomplete="off" spellcheck="false"></label>
</div>
<div>
<ul class="names" aria-live="polite">
{{names}}
</ul>
<p class="none" hidden>We couldn’t find a model with that name. Try a maker, such as Google or ByteDance.</p>
</div>
</div>
<p class="fine">This list was last checked on ${new Date(C.CHECKED).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })}. Names and logos belong to the companies that make them.</p>
</section>

<section id="chat" class="along">
<div class="talk" aria-label="An example of using Libertino inside a chat">
${C.CHAT.map(([who, text]) => `<p class="${who}">${text}</p>`).join('')}
<figure>${scene('cake', 176, 110)}<figcaption>${pixel('mark', 2)}Made with Libertino</figcaption></figure>
</div>
<div class="side"><ul class="chats">${C.CHATS.map(([name, id]) => `<li>${logo(id)}${name}</li>`).join('')}</ul><h2>It works in the chat you already use</h2><p>Connect Libertino once, and then you can simply ask for what you need. Your pictures and videos appear in the conversation, and they’re in your gallery too.</p>${go(SIGN_UP, 'Connect your chat')}</div>
</section>

<section id="who" class="declare">
<div class="show" data-show>
<div class="beams" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
<div class="shout"><h2>The art of making what you want</h2><p>You bring the idea, and we’ll help you with everything after that. It’s a lovely feeling to see something you imagined come to life.</p>${go(SIGN_UP, 'Start creating')}</div>
<button type="button" class="star" data-star aria-label="Rooster on stage">${pixel('star', 11)}</button>
<div class="crowd" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => pixel(FANS[(i * 5 + (i >> 2)) % 7], 9)).join('')}</div>
</div>
<ul>${C.PEOPLE.map(([id, hue, title, text]) => `<li><figure class="pop ${hue}">${scene(id, 132, 100)}</figure><h3>${title}</h3><p>${text}</p></li>`).join('')}</ul>
</section>

<section id="examples">
<div class="top"><h2>A few ideas to get you started</h2>${go(SIGN_UP, 'Try your own idea')}</div>
<div class="tabs" data-tabs="7000">
<div class="tablist" role="tablist" aria-label="Examples" aria-orientation="vertical">${C.SAMPLES.map((s, i) => `<button type="button" role="tab" id="tab-${s.id}" aria-controls="say-${s.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${icon(s.icon)}${s.name}</button>`).join('')}</div>
<div class="panels">
${each(C.SAMPLES, sample)}
</div>
</div>
<p class="fine">We drew the pixel pictures on this page ourselves, to show the idea. What you make will be real photos and videos in any style you like.</p>
</section>

<section id="how" class="sand">
<h2 class="big">From your idea <br>to the finished thing</h2>
<ol class="grid4 path">${C.STEPS.map(([i, title, text]) => `<li>${icon(i)}<h3>${title}</h3><p>${text}</p></li>`).join('')}</ol>
<div class="ledger">
<div><h3>What you pay for</h3>${marked('check', C.PAY)}</div>
<div><h3>What you never pay for</h3>${marked('cross', C.NO_PAY)}</div>
</div>
</section>

<section id="different">
<div class="top"><h2>Why it’s easier with Libertino</h2></div>
<table class="versus">
<thead><tr><th scope="col"><span class="sr">Feature</span></th><th scope="col">Libertino</th><th scope="col">Separate tools</th></tr></thead>
<tbody>
${each(C.VERSUS, ([what, us, them]) => `<tr><th scope="row">${what}</th><td data-who="Libertino"><span class="yes">${pixel('check', 2)}${us}</span></td><td data-who="Separate tools">${them}</td></tr>`)}
</tbody>
</table>
<div class="top"><h3 class="h2">Nine subscriptions, or one balance</h3><p>Here’s what a plan at each company would cost you.</p></div>
${bills()}
</section>

<section id="pricing">
<div class="top"><h2>Choose the plan that suits you</h2><p>Making things always uses credits, at one cent each. The monthly plans add social posting.</p></div>
<div class="tiers">${C.TIERS.map(tier).join('')}</div>
<div class="plans">
<div class="plan" data-pay>
<h3>Your credits</h3><p class="for">Start with $5, and add more whenever you like</p>
<p class="price">$<b data-dollars>${C.AMOUNTS[0]}</b></p><p class="bill"><b data-credits>${count(C.AMOUNTS[0] * 100)}</b> credits, yours to keep</p>
<fieldset class="amounts"><legend class="sr">How much to add</legend>${C.AMOUNTS.map((a, i) => `<label><input type="radio" name="amount" value="${a}"${i ? '' : ' checked'}><span>$${a}</span></label>`).join('')}</fieldset>
${go(SIGN_UP, 'Add credits', 'dark')}
${marked('check', C.PAID)}
</div>
<div class="limits"><table>
<caption>What your credits can make</caption>
<thead><tr><th scope="col">For example</th><th scope="col">Credits</th><th scope="col">With $<span data-dollars>${C.AMOUNTS[0]}</span></th></tr></thead>
<tbody>${C.PRICES.map(([what, name, credits]) => `<tr><th scope="row">${logoFor(name)}${what}<small>${name}</small></th><td>${credits}</td><td>About <span data-each="${credits}">${count(Math.floor((C.AMOUNTS[0] * 100) / credits))}</span></td></tr>`).join('')}</tbody>
</table></div>
</div>
</section>

<section id="questions" class="asks">
<div class="lead-in"><h2>Common questions</h2><p>If yours isn’t here, please write to us at <a href="mailto:support@libertino.chat">support@libertino.chat</a>.</p></div>
<div>
${each(C.QUESTIONS, ([q, a]) => `<details><summary>${q}${pixel('plus', 2)}</summary><p>${a}</p></details>`)}
</div>
</section>

<section class="call">
<div class="sky-show" data-fireworks aria-hidden="true"></div>
<div><h2>What would you like to make?</h2>${go(SIGN_UP, 'Start creating')}</div>
</section>

<section class="night">
<h2>If you’d like ${hold('to know more')}</h2>
<div>${C.DEEPER.map(([i, title, text, href]) => `<a href="${href}">${icon(i)}<h3>${title}</h3><p>${text}</p></a>`).join('')}</div>
</section>
</main>

${footer('')}
</body>
</html>
`).replace('{{names}}', () => C.KINDS.map(([kind]) => C.MODELS[kind].map(model(kind)).join('\n')).join('\n'));

// The page around every blog post. src/lib/blog.ts fills in {{head}} and {{main}} when someone asks for a page.
export const renderShell = () => settle(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{{head}}
<meta name="theme-color" content="#fbfaf6">
<link rel="icon" href="/icon.svg?v=2">
<link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/blog.css">
<script src="/blog.js" defer></script>
</head>
<body>
${bar('/')}
<main>
{{main}}
<section class="try"><h2>Make it from the chat you already use</h2><p>Connect Libertino once, then ask for a picture, a video, a voice or a song. You can start with $5, and you see every price first.</p>${go(SIGN_UP, 'Start creating')}</section>
</main>
${footer('/')}
</body>
</html>
`);

export const renderBlogCss = () => `/* Built by homepage/build.mjs from page.css, blog.css and guides.css. */\n${css()}\n${['blog.css', 'guides.css'].map((name) => readFileSync(new URL(name, import.meta.url), 'utf8').trim()).join('\n')}\n`;
