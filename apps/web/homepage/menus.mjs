// The bar, its menus and the footer, for the homepage, the blog and the guide pages.
// Guides go live one at a time, so a link to one is written with data-live, and src/lib/menus.ts decides when a page is asked for:
// a live guide gets its link, one that isn't live leads to its section on the homepage, and without a section it's left out.
import { pixel } from './pixels.mjs';

// The words, the guide or page, the section of the homepage that stands in for it, and a few words about it.
const MAKE = [
  ['Make', [
    ['Videos from words', '/tools/text-to-video', '#videos', 'Describe a scene and watch it'],
    ['Videos from a picture', '/tools/image-to-video', '', 'Bring a photo to life'],
    ['Product photos', '', '#photos', 'One photo, a whole set'],
    ['Reels', '/tools/reels-maker', '', 'Tall videos for your pages'],
    ['Ads', '/tools/ad-maker', '', 'From a product photo or link'],
    ['Voices', '/tools/voiceover', '#voices', 'Have your script read aloud'],
    ['Music', '/tools/music-maker', '#music', 'Songs and background tracks'],
  ]],
  ['Edit', [
    ['Video editor', '/tools/video-editor', '#editor', 'Cut and join by asking'],
    ['Join clips', '/tools/join-clips', '', 'Up to 20 in one video'],
    ['Captions', '/tools/add-captions', '', 'Timed to what’s said'],
    ['Resize for each platform', '/tools/resize-for-each-platform', '', 'Tall, square and wide'],
    ['Save a frame', '/tools/save-a-frame', '', 'A still from any clip'],
    ['Photo editor', '/tools/photo-editor', '#edits', 'Change anything in a picture'],
    ['Remove a background', '/tools/transparent-backgrounds', '', 'Get a clean cutout'],
  ]],
  ['Post', [
    ['Social posting', '/tools/post-from-your-chat', '#posting', 'Nine networks, from your chat'],
    ['Social calendar', '/tools/social-calendar', '', 'Plan your posts ahead'],
  ]],
];
const JOBS = [
  ['Food and drink', [['Restaurants', 'restaurants'], ['Cafes', 'cafes'], ['Bakeries', 'bakeries'], ['Food trucks', 'food-trucks']]],
  ['Online shops', [['Shopify', 'shopify'], ['Etsy', 'etsy'], ['Amazon', 'amazon-listings'], ['WooCommerce', 'woocommerce'], ['Beauty brands', 'beauty-brands'], ['Fashion brands', 'fashion-brands']]],
  ['Creators', [['Instagram', 'instagram'], ['TikTok', 'tiktok'], ['YouTube', 'youtube'], ['Musicians', 'musicians'], ['Authors', 'authors'], ['Podcasters', 'podcasters'], ['Filmmakers', 'filmmakers']]],
  ['Teams and local business', [['Social media managers', 'social-media-managers'], ['Marketing agencies', 'marketing-agencies'], ['Real estate agents', 'real-estate-agents'], ['Hotels', 'hotels'], ['Local services', 'local-services'], ['Gyms', 'gyms'], ['Teachers', 'teachers']]],
].map(([title, links]) => [title, links.map(([words, slug]) => [words, `/for/${slug}`, ''])]);
const LEARN = [
  ['Get started', [
    ['How it works', '', '#how'],
    ['Connect it to Claude', '/how-to/connect-libertino-to-claude', '#chat'],
    ['Connect it to ChatGPT', '/how-to/connect-libertino-to-chatgpt', ''],
    ['How credits work', '/how-to/how-credits-work', '#pricing'],
    ['Edit and post in Claude', '', '/help/claude'],
    ['Common questions', '', '#questions'],
  ]],
  ['How-to guides', [
    ['Write a good picture prompt', '/how-to/write-a-picture-prompt', ''],
    ['Write a good video prompt', '/how-to/write-a-video-prompt', ''],
    ['Choose a video model', '/how-to/choose-a-video-model', ''],
    ['Make a longer video', '/how-to/make-a-longer-video', ''],
    ['Spend less on AI video', '/how-to/spend-less-on-ai-video', ''],
  ]],
];

/** A link to a page that may not be live yet. */
export const liveLink = (to, instead, words, cls = '') => `<a href="${to}"${cls && ` class="${cls}"`} data-live="${instead}">${words}</a>`;
const link = (home) => ([words, guide, section, about]) => {
  const inside = about ? `${words}<small>${about}</small>` : words, there = section.startsWith('/') ? section : section && home + section;
  return guide ? liveLink(guide, there, inside) : `<a href="${there}">${inside}</a>`;
};
// A column whose links are all left out is left out too.
const column = (home) => ([title, links]) => `<div class="col"><b>${title}</b>${links.map(link(home)).join('')}</div>`;
const more = (links) => `<p class="more">${links}</p>`;
// Without a link inside, the menu becomes a plain link to `instead`.
const menu = (name, words, instead, inside) => `<details name="menu" data-menu="${name}" data-else="${instead}"><summary>${words}${pixel('down', 2)}</summary><div class="panel ${name}">${inside}</div></details>`;

export const bar = (home, signUp) => `<header class="bar">
<a href="/" class="name">${pixel('mark', 2)}Libertino</a>
<nav id="menu" aria-label="Main">
${menu('make', 'What you can make', `${home}#features`, MAKE.map(column(home)).join('') + more(liveLink('/tools', `${home}#features`, 'See every tool')))}
${menu('shown', 'Examples', `${home}#examples`, `<!--shots:4-->${more(liveLink('/examples', '', 'See every example') + `<a href="${home}#examples">Ideas to get you started</a>`)}`)}
${menu('jobs', 'Who it’s for', `${home}#who`, JOBS.map(column(home)).join('') + more(liveLink('/for', '', 'See every kind of work')))}
<a href="${home}#models">Models</a>
${menu('learn', 'Learn', `${home}#how`, `${LEARN.map(column(home)).join('')}<div class="col"><b>New on the blog</b><!--posts:3--></div>${more(liveLink('/how-to', '', 'See every how-to guide') + '<a href="/blog">Read the blog</a>' + liveLink('/models', '', 'New models') + liveLink('/tests', '', 'Model tests'))}`)}
<a href="${home}#pricing">Pricing</a>
<a href="/login?to=studio" class="late">Log in</a>
</nav>
<a href="/login?to=studio" class="in">Log in</a><a href="${signUp}" class="start">Start creating</a>
<button type="button" class="open" aria-controls="menu" aria-expanded="false" aria-label="Menu">${pixel('menu', 2)}${pixel('cross', 2)}</button>
</header>`;

export const footer = (home) => `<footer>
<div class="cols">
<nav aria-label="Product"><h3>Product</h3><a href="${home}#features">What you can make</a><a href="${home}#models">Models</a><a href="${home}#pricing">Pricing</a><a href="/login?to=studio">Log in</a></nav>
<nav aria-label="Explore"><h3>Explore</h3>${[['/tools', 'Tools'], ['/examples', 'Examples'], ['/for', 'Who it’s for'], ['/how-to', 'How-to guides'], ['/models', 'New models'], ['/tests', 'Model tests']].map(([to, words]) => liveLink(to, '', words)).join('')}<a href="/blog">Blog</a></nav>
<nav aria-label="Learn"><h3>Learn</h3><a href="${home}#how">How it works</a><a href="${home}#chat">In your chat</a><a href="${home}#examples">Ideas to try</a><a href="${home}#questions">Questions</a></nav>
<nav aria-label="Company"><h3>Company</h3><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/rules">Rules</a><a href="/support">Support</a><a href="mailto:support@libertino.chat">support@libertino.chat</a></nav>
</div>
<div class="small">
<p>Run by Perceptric LLC. For adults 18 and over.</p>
</div>
<div class="sign" aria-hidden="true">${pixel('rooster', 5, 'perch')}<b>Libertino</b></div>
</footer>`;
