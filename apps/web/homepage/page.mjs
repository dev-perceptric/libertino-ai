// Turns content.mjs into the homepage's HTML. build.mjs writes it to public/home.html.
import { readFileSync } from 'node:fs';
import * as C from './content.mjs';
import { pixel } from './pixels.mjs';

const css = () => readFileSync(new URL('page.css', import.meta.url), 'utf8').trim();
const each = (list, draw) => list.map(draw).join('\n');
const icon = (name) => pixel(name, 2);
const go = (href, label, cls = '', extra = '') => `<a href="${href}" class="btn${cls && ` ${cls}`}"${extra}>${label}${pixel('next', 2, 'go')}</a>`;
// Two versions of one thing. Only the true one shows: see [data-sealed] in page.js.
const both = (tag, cls, open, sealed) => `<${tag} class="when-open${cls && ` ${cls}`}">${open}</${tag}><${tag} class="when-sealed${cls && ` ${cls}`}">${sealed}</${tag}>`;
const code = (text) => `<code>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`;

const SCENES = {
  files: `<div class="desk">${[['photo', 'beach.jpg'], ['pdf', 'lease.pdf'], ['codeart', 'app.py'], ['micart', 'Voice note']].map(([art, name]) => `<figure>${pixel(art, 6)}<figcaption>${name}</figcaption></figure>`).join('')}</div>`,
  picture: '<div class="card shot"><canvas width="64" height="48" data-painting></canvas><p>a hot-air balloon over lavender at sunset</p></div>',
};
const words = ({ title, text, points }) => `<h3>${title}</h3><p>${text}</p><ul>${points.map((p) => `<li>${pixel('check', 2)}${p}</li>`).join('')}</ul>`;
const row = (r) => `<article class="row reveal" id="${r.id}">
<div class="words">${r.open ? both('div', '', words(r.open), words(r.sealed)) : words(r)}</div>
<div class="scene ${r.hue}" data-field="${r.hue}">${r.scene ? SCENES[r.scene] : `<div class="card stage" data-figure="${r.figure}"></div>`}</div>
</article>`;

const path = (steps) => steps.map(([title, text], i) => `<li>${icon(C.PATH_ICONS[i])}<h3>${title}</h3><p>${text}</p></li>`).join('');
const models = (list) => list.map(([name, hint, pro]) => `<li><b>${name}</b><span>${hint}</span><i${pro ? ' class="pro"' : ''}>${pro ? 'Pro' : 'Free'}</i></li>`).join('');
const strip = (list) => [0, 1].map((copy) => `<ul${copy ? ' aria-hidden="true"' : ''}>${list.map(([name]) => `<li>${name}</li>`).join('')}</ul>`).join('');
const marked = (mark, list) => `<ul>${list.map((t) => `<li>${pixel(mark, 2)}${t}</li>`).join('')}</ul>`;

const sample = (s, i) => `<div class="sample" role="tabpanel" id="say-${s.id}" aria-labelledby="tab-${s.id}"${i ? ' hidden' : ''}>
<div class="ask-card"><span>You ask</span><p>${s.ask}</p>${s.askCode ? code(s.askCode) : ''}</div>
<div class="ask-card"><span>Then you say</span><p>${s.then}</p></div>
<div class="reply ${s.hue}"><div>${s.answer.map((p) => `<p>${p}</p>`).join('')}${s.code ? code(s.code) : ''}</div><span>Libertino</span></div>
</div>`;

const quote = ([words, from]) => `<figure class="right"><blockquote>${words}</blockquote><figcaption>${from}</figcaption></figure>`;
const SIGN_UP = '/chat/agent';
const photo = (id, alt, w, h, how = '') => `<span class="photo" data-sharpen><img src="/img/people/${id}.webp" width="${w}" height="${h}"${how ? '' : ' loading="lazy"'} alt="${alt}"></span>`;
const FANS = ['fan', 'fist', 'flame', 'fist', 'fan', 'flame', 'fist'];

export const render = () => `<!doctype html>
<!-- Built by homepage/build.mjs. Change the files in homepage/, not this one. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Libertino: The AI for Creative Liberty</title>
<meta name="description" content="Libertino is a private, open-minded AI for adults. Write, ask and create freely, with conversations that stay on your device.">
<meta name="theme-color" content="#fbfaf6">
<link rel="icon" href="/icon.svg">
<link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<script src="/home.js" defer></script>
<style>
${css()}
</style>
</head>
<body>
<header class="bar">
<a href="/" class="name">${pixel('mark', 2)}Libertino</a>
<nav aria-label="Main"><a href="#features">Features</a><a href="#good-life">Our philosophy</a><a href="#examples">Examples</a><a href="#path">Privacy</a><a href="#models">Models</a><a href="#pricing">Pricing</a><a href="#questions">Questions</a></nav>
<a href="/login" class="in">Log in</a><a href="${SIGN_UP}" class="start">Start chatting</a>
</header>

<main>
<div class="hero">
<div class="blocks" aria-hidden="true"><i class="b1"></i><i class="b2"></i><i class="b3"></i><i class="b4"></i><i class="b5"></i><i class="b6"></i><i class="b7"></i></div>
<button type="button" class="bird" data-bird aria-label="Rooster">${pixel('rooster', 4)}</button>
<div class="air" aria-hidden="true">${pixel('balloon', 4)}</div>
<div class="tower" aria-hidden="true">${pixel('tower', 4)}</div>
<h1>The AI for <span class="nowrap">${pixel('torch', 4, 'torch')}Creative</span> Liberty</h1>
<p class="lead">Libertino is a private, open-minded AI that helps you write, explore ideas and make pictures, with conversations that stay on your device.</p>
<a href="/chat/agent" class="ask"><b>Ask anything</b><i>${pixel('up', 2)}</i></a>
<p class="note">For adults 18 and over. It’s free to start, and there’s nothing to install.</p>
</div>

<div class="strip" aria-label="Models you can pick">${both('div', 'run', strip(C.MODELS.open), strip(C.MODELS.sealed))}</div>

<section class="moods" data-tabs="4200">
<div class="feel">
<h2>Today I feel</h2>
<div role="tablist" aria-label="Moods">${C.MOODS.map(([word, id], i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="mood-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${word}</button>`).join('')}</div>
</div>
<div class="faces">${C.MOODS.map(([word, id, who, story, say], i) => `<div class="face" role="tabpanel" id="mood-${id}" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}>
${photo(id, who, 1100, 1028, i ? '' : 'eager')}
<div><p>${story}</p><a href="${SIGN_UP}">“${say}”${pixel('next', 2)}</a><small>${who}</small></div>
</div>`).join('')}</div>
</section>

<section id="features">
<h2 class="big">A comfortable place <br>to think and create</h2>
<div class="rows">
<nav class="index" aria-label="Features">${C.ROWS.map((r) => `<a href="#${r.id}">${r.nav}${pixel('next', 2)}</a>`).join('')}</nav>
<div>
${each(C.ROWS, row)}
</div>
</div>
</section>

<section class="painting" aria-label="Liberty Leading the People">
<figure><img src="/img/liberty-hero.jpg" width="1848" height="1556" loading="lazy" alt="Liberty Leading the People by Delacroix, with the French flag rebuilt from red, white and blue squares"><figcaption>Eugène Delacroix, Liberty Leading the People, 1830. Public domain.</figcaption></figure>
<div><h2>A little more liberty in everyday life</h2><p>When Delacroix painted Liberty in 1830, he gave her the ease of someone who knows exactly who she is. We’d love for you to feel some of that here, whether you’re writing a novel or just thinking something through.</p>${quote(C.RIGHT)}${go(SIGN_UP, 'Start a conversation')}</div>
</section>

<section id="good-life" class="declare">
<div class="show" data-show>
<div class="beams" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
<div class="shout"><h2>The art of doing what you want</h2><p>Everyone deserves a place where they can be fully themselves. We built Libertino to be one of them, and we’re glad you’re here.</p>${go(SIGN_UP, 'Start chatting')}</div>
<button type="button" class="star" data-star aria-label="Rooster on stage">${pixel('star', 11)}</button>
<div class="crowd" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => pixel(FANS[(i * 5 + (i >> 2)) % 7], 9)).join('')}</div>
</div>
<ul>${C.PLEASURES.map(([id, who, hue, title, text]) => `<li><figure class="pop ${hue}">${photo(id, who, 720, 655)}<figcaption>${who}</figcaption></figure><h3>${title}</h3><p>${text}</p></li>`).join('')}</ul>
</section>

<section id="examples">
<div class="top"><h2>A few conversations to give you an idea</h2>${go(SIGN_UP, 'Ask your own question')}</div>
<div class="tabs" data-tabs="7000">
<div class="tablist" role="tablist" aria-label="Examples" aria-orientation="vertical">${C.SAMPLES.map((s, i) => `<button type="button" role="tab" id="tab-${s.id}" aria-controls="say-${s.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${icon(s.icon)}${s.name}</button>`).join('')}</div>
<div class="panels">
${each(C.SAMPLES, sample)}
</div>
</div>
<p class="fine">We wrote these examples to show you the style. Real replies will be different, and AI can make mistakes.</p>
</section>

<section id="uses">
<div class="top"><h2>Some of the ways people can use Libertino</h2></div>
<ul class="grid4">${C.USES.map(([i, title, text, say]) => `<li>${icon(i)}<h3>${title}</h3><p>${text}</p><q>${say}</q></li>`).join('')}</ul>
</section>

<section id="path" class="sand">
<h2 class="big">How we look after <br>your messages</h2>
${both('ol', 'grid4 path', path(C.PATHS.open), path(C.PATHS.sealed))}
<div class="ledger">
<div><h3>What we keep</h3>${marked('check', C.STORED)}</div>
<div><h3>What we never keep</h3>${marked('cross', C.NOT_STORED)}</div>
<div class="more"><p>Our privacy page explains all of this in plain words, and it only takes a few minutes to read.</p>${go('/privacy', 'Read the privacy page')}</div>
</div>
</section>

<section id="models">
<div class="top"><h2>Meet the models</h2><p>They’re all open models, and you can switch between them whenever you like.</p></div>
${both('ul', 'models', models(C.MODELS.open), models(C.MODELS.sealed))}
</section>

<section id="people" class="people">
<div class="top"><h2>Some of the people <br>who inspire us</h2></div>
<figure class="wide">${photo('washington', 'Washington Crossing the Delaware, by Emanuel Leutze, 1851', 1900, 905)}<figcaption><b>George Washington</b> On Christmas night in 1776 he led his army across the icy Delaware River, a moment Emanuel Leutze painted 75 years later.</figcaption></figure>
<ul>${C.PEOPLE.map(([id, who, line]) => `<li>${photo(id, who, 640, 771)}<h3>${who}</h3><p>${line}</p></li>`).join('')}</ul>
<p class="fine">The portraits on this page come from the Open Access collection of The Metropolitan Museum of Art.</p>
</section>

<section id="different">
<div class="top"><h2>How Libertino compares</h2></div>
<table class="versus">
<thead><tr><th scope="col"><span class="sr">Feature</span></th><th scope="col">Libertino</th><th scope="col">Most AI chats</th></tr></thead>
<tbody>
${each(C.VERSUS, ([what, us, them, when]) => `<tr${when ? ` class="when-${when}"` : ''}><th scope="row">${what}</th><td data-who="Libertino"><span class="yes">${pixel('check', 2)}${us}</span></td><td data-who="Most AI chats">${them}</td></tr>`)}
</tbody>
</table>
</section>

<section id="pricing">
<div class="top"><h2>Simple plans, with a free one to start</h2>
<fieldset class="switch" aria-label="Billing period"><label><input type="radio" name="period" value="month" checked>Monthly</label><label><input type="radio" name="period" value="year">Yearly</label></fieldset>
</div>
<div class="plans">
<div class="plan">
<h3>Free</h3><p class="for">For getting to know Libertino</p>
<p class="price">$0</p><p class="bill">Free for as long as you like</p>
${go(SIGN_UP, 'Start for free')}
${marked('check', C.FREE)}
</div>
<div class="plan plan-pro" data-period="month">
<h3>Pro</h3><p class="for">For when you use it every day</p>
<p class="price"><b class="monthly">$18</b><b class="yearly">$15</b><span> a month</span></p>
<p class="bill"><span class="monthly">You can cancel at any time</span><span class="yearly">$180 a year, which gives you 2 months free</span></p>
${go(SIGN_UP, 'Get Pro', 'dark', ' data-get-pro')}
${marked('check', C.PRO)}
</div>
<div class="limits"><table>
<caption>Every limit, side by side</caption>
<thead><tr><th scope="col"><span class="sr">Limit</span></th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
<tbody>${C.LIMITS.map(([what, free, pro]) => `<tr><th scope="row">${what}</th><td>${free}</td><td>${pro}</td></tr>`).join('')}</tbody>
</table></div>
</div>
</section>

<section id="questions" class="asks">
<div class="lead-in"><h2>Common questions</h2><p>If yours isn’t here, please write to us at <a href="mailto:support@libertino.chat">support@libertino.chat</a>.</p></div>
<div>
${each(C.QUESTIONS, ([q, a]) => `<details><summary>${q}${pixel('plus', 2)}</summary>${typeof a === 'string' ? `<p>${a}</p>` : both('p', '', a.open, a.sealed)}</details>`)}
</div>
</section>

<section class="call">
<div class="sky-show" data-fireworks aria-hidden="true"></div>
<div><h2>What would you like to talk about?</h2>${go('/chat/agent', 'Start a conversation')}</div>
</section>

<section class="night">
<h2>If you’d like to know more</h2>
<div>${C.DEEPER.map(([i, title, text, href]) => `<a href="${href}">${icon(i)}<h3>${title}</h3><p>${text}</p></a>`).join('')}</div>
</section>
</main>

<footer>
<div class="cols">
<nav aria-label="Product"><h3>Product</h3><a href="/chat/agent">Chat</a><a href="#models">Models</a><a href="#pricing">Pricing</a><a href="/login">Log in</a></nav>
<nav aria-label="Learn"><h3>Learn</h3><a href="#good-life">Our philosophy</a><a href="#examples">Examples</a><a href="#path">How privacy works</a><a href="#questions">Questions</a></nav>
<nav aria-label="Company"><h3>Company</h3><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/rules">Rules</a><a href="mailto:support@libertino.chat">support@libertino.chat</a></nav>
</div>
<div class="small">
<p>If you need to talk to someone right now, you can find a free helpline at <a href="https://findahelpline.com">findahelpline.com</a>.</p>
<p>Run by Perceptric LLC. For adults 18 and over.</p>
</div>
<div class="sign" aria-hidden="true">${pixel('rooster', 5, 'perch')}<b>Libertino</b></div>
</footer>
</body>
</html>
`;
