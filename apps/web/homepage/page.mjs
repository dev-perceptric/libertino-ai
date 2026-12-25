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

const quote = ([words, from], cls = '') => `<figure class="right${cls && ` ${cls}`}"><blockquote>${words}</blockquote><figcaption>${from}</figcaption></figure>`;
const SIGN_UP = '/chat/agent';

export const render = () => `<!doctype html>
<!-- Built by homepage/build.mjs. Change the files in homepage/, not this one. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Libertino: The AI for Creative Liberty</title>
<meta name="description" content="Think without permission. Write without fear. A private, open-minded AI for adults, with chats that stay on your device.">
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
<nav aria-label="Main"><a href="#features">Features</a><a href="#declaration">Declaration</a><a href="#examples">Examples</a><a href="#path">Privacy</a><a href="#models">Models</a><a href="#pricing">Pricing</a><a href="#questions">Questions</a></nav>
<a href="/login" class="in">Log in</a><a href="${SIGN_UP}" class="start">Start chatting</a>
</header>

<main>
<div class="hero">
<div class="blocks" aria-hidden="true"><i class="b1"></i><i class="b2"></i><i class="b3"></i><i class="b4"></i><i class="b5"></i><i class="b6"></i><i class="b7"></i></div>
<button type="button" class="bird" data-bird aria-label="Rooster">${pixel('rooster', 4)}</button>
<div class="air" aria-hidden="true">${pixel('balloon', 4)}</div>
<div class="tower" aria-hidden="true">${pixel('tower', 4)}</div>
<h1>The AI for <span class="nowrap">${pixel('torch', 4, 'torch')}Creative</span> Liberty</h1>
<p class="lead">Think without permission. Write without fear. Keep every word yours.</p>
<a href="/chat/agent" class="ask"><b>Ask anything</b><i>${pixel('up', 2)}</i></a>
<p class="note">Private and open-minded, for adults. Free to try.</p>
</div>

<div class="strip" aria-label="Models you can pick">${both('div', 'run', strip(C.MODELS.open), strip(C.MODELS.sealed))}</div>

<section class="sand outlook">
<svg class="strings" data-strings aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 1440 520"></svg>
<h2>No company should own</h2>
<ul data-words>${C.OUTLOOK.map((w, i) => `<li${i ? '' : ' class="on"'}>${w}</li>`).join('')}</ul>
</section>

<section id="features">
<h2 class="big">Your mind <br>answers to no one.</h2>
<div class="rows">
<nav class="index" aria-label="Features">${C.ROWS.map((r) => `<a href="#${r.id}">${r.nav}${pixel('next', 2)}</a>`).join('')}</nav>
<div>
${each(C.ROWS, row)}
</div>
</div>
</section>

<section class="painting" aria-label="Liberty Leading the People">
<figure><img src="/img/liberty-hero.jpg" width="1848" height="1556" loading="lazy" alt="Liberty Leading the People by Delacroix, with the French flag rebuilt from red, white and blue squares"><figcaption>Eugène Delacroix, Liberty Leading the People, 1830. Public domain.</figcaption></figure>
<div><h2>She didn’t ask permission either.</h2><p>In 1830 Paris rose up, and Delacroix painted Liberty leading the way. The barricades look different now: a question you almost deleted, a story you were told to soften, a machine that says no.</p><p>Pick up the flag.</p>${go(SIGN_UP, 'Speak freely')}</div>
</section>

<section id="declaration" class="declare">
${quote(C.RIGHTS.speech, 'h2')}
<ol>${C.ARTICLES.map(([title, text], i) => `<li><span>Article ${i + 1}</span><h3>${title}</h3><p>${text}</p></li>`).join('')}</ol>
</section>

<section id="examples">
<div class="top"><h2>Ask what you were told not to.</h2>${go(SIGN_UP, 'Ask your own')}</div>
<div class="tabs" data-tabs>
<div class="tablist" role="tablist" aria-label="Examples" aria-orientation="vertical">${C.SAMPLES.map((s, i) => `<button type="button" role="tab" id="tab-${s.id}" aria-controls="say-${s.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${icon(s.icon)}${s.name}</button>`).join('')}</div>
<div class="panels">
${each(C.SAMPLES, sample)}
</div>
</div>
<p class="fine">We wrote these to show the style. Real replies will differ, and AI can be wrong.</p>
</section>

<section id="uses">
<div class="top"><h2>What free people ask.</h2></div>
<ul class="grid4">${C.USES.map(([i, title, text, say]) => `<li>${icon(i)}<h3>${title}</h3><p>${text}</p><q>${say}</q></li>`).join('')}</ul>
</section>

<section id="path" class="sand">
<h2 class="big">Don’t trust us. <br>Follow the message.</h2>
${both('ol', 'grid4 path', path(C.PATHS.open), path(C.PATHS.sealed))}
<div class="ledger">
<div><h3>What we store</h3>${marked('check', C.STORED)}</div>
<div><h3>What we never store</h3>${marked('cross', C.NOT_STORED)}</div>
<div class="more"><p>Freedom needs receipts. Ours are short and in plain words.</p>${go('/privacy', 'Read the privacy page')}</div>
</div>
</section>

<section id="models">
<div class="top"><h2>No single AI rules here.</h2><p>All open models. Change sides whenever you like.</p></div>
${both('ul', 'models', models(C.MODELS.open), models(C.MODELS.sealed))}
</section>

<section id="limits" class="willing">
${quote(C.RIGHTS.limit)}
<div class="will"><h2>Free to write</h2>${marked('check', C.WRITES)}</div>
<div class="wont"><h2>The line we hold</h2>${marked('cross', C.REFUSES)}</div>
</section>

<section id="different">
<div class="top"><h2>Tame AI, or free AI.</h2></div>
<table class="versus">
<thead><tr><th scope="col"><span class="sr">Feature</span></th><th scope="col">Libertino</th><th scope="col">Most AI chats</th></tr></thead>
<tbody>
${each(C.VERSUS, ([what, us, them, when]) => `<tr${when ? ` class="when-${when}"` : ''}><th scope="row">${what}</th><td data-who="Libertino"><span class="yes">${pixel('check', 2)}${us}</span></td><td data-who="Most AI chats">${them}</td></tr>`)}
</tbody>
</table>
</section>

<section id="pricing">
<div class="top"><h2>The price of liberty.</h2>
<fieldset class="switch" aria-label="Billing period"><label><input type="radio" name="period" value="month" checked>Monthly</label><label><input type="radio" name="period" value="year">Yearly</label></fieldset>
</div>
<div class="plans">
<div class="plan">
<h3>Free</h3><p class="for">Where every voice starts</p>
<p class="price">$0</p><p class="bill">No card, free for as long as you like</p>
${go(SIGN_UP, 'Start for free')}
${marked('check', C.FREE)}
</div>
<div class="plan plan-pro" data-period="month">
<h3>Pro</h3><p class="for">For people with more to say</p>
<p class="price"><b class="monthly">$18</b><b class="yearly">$15</b><span> a month</span></p>
<p class="bill"><span class="monthly">Cancel any time</span><span class="yearly">$180 a year, 2 months free</span></p>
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
<div class="lead-in"><h2>Question everything.</h2><p>Something else? Write to <a href="mailto:support@libertino.chat">support@libertino.chat</a>.</p></div>
<div>
${each(C.QUESTIONS, ([q, a]) => `<details><summary>${q}${pixel('plus', 2)}</summary>${typeof a === 'string' ? `<p>${a}</p>` : both('p', '', a.open, a.sealed)}</details>`)}
</div>
</section>

<section class="call">
<div><h2>Raise your flag.</h2>${go('/chat/agent', 'Speak freely', 'dark')}</div>
<div class="wind" data-flag aria-hidden="true"></div>
</section>

<section class="night">
<h2>Read before you trust.</h2>
<div>${C.DEEPER.map(([i, title, text, href]) => `<a href="${href}">${icon(i)}<h3>${title}</h3><p>${text}</p></a>`).join('')}</div>
</section>
</main>

<footer>
<div class="cols">
<nav aria-label="Product"><h3>Product</h3><a href="/chat/agent">Chat</a><a href="#models">Models</a><a href="#pricing">Pricing</a><a href="/login">Log in</a></nav>
<nav aria-label="Learn"><h3>Learn</h3><a href="#declaration">Declaration</a><a href="#examples">Examples</a><a href="#path">How privacy works</a><a href="#questions">Questions</a></nav>
<nav aria-label="Company"><h3>Company</h3><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/rules">Rules</a><a href="mailto:support@libertino.chat">support@libertino.chat</a></nav>
</div>
<div class="small">
<p>Need to talk to someone now? Find a free helpline at <a href="https://findahelpline.com">findahelpline.com</a>.</p>
<p>Run by Perceptric LLC. For adults 18 and over.</p>
</div>
<div class="bands" lang="fr">${pixel('torch', 9, 'statue')}<b>Liberté</b><b>Égalité</b><b>Vie privée</b>${pixel('rooster', 3, 'perch')}</div>
</footer>
</body>
</html>
`;
