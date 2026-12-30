// What the homepage says. The models come from models.json, which models.mjs fetches from OpenRouter, with the few we get from fal. src/homepage.test.ts checks the names and prices.
import { readFileSync } from 'node:fs';

const { checked, ...kinds } = JSON.parse(readFileSync(new URL('models.json', import.meta.url), 'utf8'));
// The names that drift past under the headline. They also come first in the list, and tools that only edit come last.
export const FAMOUS = ['Seedance 2.6', 'Nano Banana 3', 'Eleven v4', 'Kling 4.0', 'Veo 3.1', 'GPT Image 2.6 Sunburst', 'Lyria 4', 'Gemini Omni 1.2 Flash', 'FLUX 3.1 Video', 'Seedream 5.5', 'Gen-4.5', 'Wan 3.0', 'Recraft V4.1 Pro', 'Grok Imagine Video 1.5', 'Muse Video 2'];
const place = ({ name, facts }) => (FAMOUS.includes(name) ? FAMOUS.indexOf(name) : /^(Sharpens|Edits|Removes|Turns)/.test(facts) ? 99 : 50);
export const MODELS = Object.fromEntries(Object.entries(kinds).map(([kind, list]) => [kind, list.toSorted((a, b) => place(a) - place(b))]));
export const CHECKED = checked;
export const TOTAL = Object.values(kinds).flat().length;

// Everyone who makes a model here, the ones with the most models first. Their logos are in public/logos.
export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
const made = Object.groupBy(Object.values(kinds).flat(), (m) => m.maker);
export const MAKERS = Object.keys(made).toSorted((a, b) => made[b].length - made[a].length);
// Some models are better known by a logo of their own.
const OWN = ['Nano Banana', 'Gemini', 'Hailuo', 'Grok'];
export const logoOf = ({ name, maker }) => slug(OWN.find((own) => name.startsWith(own)) ?? maker);
export const modelNamed = (name) => Object.values(kinds).flat().find((m) => m.name === name);
export const KINDS = [
  ['video', 'Video', 'Clips and ads, most of them with sound'],
  ['picture', 'Pictures', 'New pictures, photo edits and vector art'],
  ['voice', 'Voices', 'Voiceovers and narration'],
  ['music', 'Music', 'Songs and background tracks'],
  ['caption', 'Captions', 'Turn speech into text'],
];

// Where people talk to it: the name and its logo. The headline goes through them one by one.
export const CHATS = [['ChatGPT', 'openai'], ['Claude', 'claude'], ['Grok Bot', 'grok'], ['Codex', 'openai']];

export const PROMPTS = ['My sneakers on a sunny beach', 'A video ad for my coffee shop', 'Read this in a calm voice', 'A birthday song for my mom', 'Turn this photo into golden hour'];

// Word, scene, what it is, what to ask.
export const MAKING = [
  ['photos', 'photo', 'Send one photo of your product, and we’ll place it in a studio, on a beach or anywhere else you have in mind.', 'Put my sneakers in a bright studio'],
  ['videos', 'video', 'Describe the scene, or start from a picture you already have, and watch it move with sound and music.', 'A rooster driving along the coast at sunset'],
  ['voices', 'voice', 'Paste your script and choose from hundreds of voices to read it, in the language and the mood you’d like.', 'Read this like a late-night radio host'],
  ['songs', 'song', 'Tell us the style and what the song is about, and you’ll have a full track with vocals to share.', 'A soul song about Sunday mornings'],
  ['ads', 'advert', 'Turn a product into an ad for Instagram, TikTok or your own shop, in every shape you need.', 'A juicy summer ad for our orange soda'],
  ['films', 'film', 'Plan a story scene by scene, keep the same characters throughout, and put it all together at the end.', 'A small boat finds its way home at night'],
];

export const ROWS = [
  { id: 'photos', nav: 'Product photos', hue: 'red', scene: 'photos', title: 'One photo becomes a whole photoshoot', text: 'Paste a link to your product or send a photo you took on your phone. You’ll get a matching set of pictures, and we check each one against the original so that your product still looks like your product.', points: ['Studio, lifestyle and seasonal scenes', 'Sized for your shop and your social pages'] },
  { id: 'videos', nav: 'Videos', hue: 'sky', scene: 'clip', title: 'Bring a picture to life', text: 'Start from words or from a picture, and get a finished clip with sound. You can make it longer, sharper or completely different by asking.', points: ['Clips of up to 45 seconds, and up to 4K', 'Tall, wide and square'], guide: ['/tools/text-to-video', 'See how videos from words work'] },
  { id: 'editor', nav: 'Video editor', hue: 'orange', scene: 'editor', title: 'Edit your videos by talking', text: 'Tell your chat how you’d like it cut, and Libertino puts it together. It trims and joins your clips, adds a voice, music and captions, and gives you one finished video that’s ready to post.', points: ['Cuts, crossfades, voiceovers and captions', 'Tall, wide or square from the same clips', 'Editing uses no credits, and automatic captions use about one a minute'], guide: ['/tools/video-editor', 'See everything the video editor can do'] },
  { id: 'posting', nav: 'Social posting', hue: 'pink', scene: 'post', title: 'Post it to all your social pages', text: 'Once you’re happy with something, ask your chat to post it. Libertino writes the caption with you, shows you the post first, and sends it to every page you choose, now or at a time that suits you.', points: ['Instagram, TikTok, YouTube and six more networks', 'Post now, or schedule it for later', 'Ask how your posts are doing, right in your chat', 'Included in the Creator and Agency plans'], guide: ['/tools/post-from-your-chat', 'See how posting from your chat works'] },
  { id: 'voices', nav: 'Voices', hue: 'blue', scene: 'voices', title: 'Find the right voice for it', text: 'Choose a voice that suits your brand and hear your script read back to you. If it isn’t quite right, ask for another take.', points: ['Hundreds of voices in many languages', 'Slower, warmer or more excited'], guide: ['/tools/voiceover', 'See how to choose a voice'] },
  { id: 'music', nav: 'Music', hue: 'yellow', scene: 'beats', title: 'Give it a song of its own', text: 'Describe the mood and we’ll write the music, whether it’s a full song with vocals or a quiet track to sit behind your video.', points: ['Full songs or 30-second clips', 'Made to fit under your video'], guide: ['/tools/music-maker', 'See what the music maker can do'] },
  { id: 'edits', nav: 'Edits', hue: 'green', scene: 'evening', title: 'Change anything by asking', text: 'You can swap the background, change the season, remove something or turn day into night. Tell us in your own words and we’ll take care of the rest.', points: ['Works on your own photos and videos', 'Your original is always kept'], guide: ['/tools/photo-editor', 'See what the photo editor can do'] },
  { id: 'choose', nav: 'The right model', hue: 'sand', figure: 'shift', title: 'We’ll help you choose the model', text: 'Every model is good at something different. We’ll suggest one that suits your idea and your budget, and you’re always free to pick another.', points: ['Try the same idea on several models', 'See the price of each before you start'], guide: ['/how-to/choose-a-video-model', 'Read how to choose a video model'] },
];

export const CHAT = [
  ['you', 'Can you turn this photo of our cake into a short birthday video?'],
  ['it', 'Of course. I’ll use Libertino for this. An 8-second video with sound will use about 110 credits. Shall I go ahead?'],
  ['you', 'Yes please, with some confetti.'],
];

export const PEOPLE = [
  ['bag', 'yellow', 'Online shops', 'Fill your shop with photos and videos that show each product at its best, without booking a studio.'],
  ['phone', 'red', 'Creators', 'Keep up with your posting schedule and still have time to enjoy making things.'],
  ['cup', 'green', 'Local businesses', 'Make a poster, a menu photo or a short ad for the weekend, even if you’ve never designed anything.'],
  ['guitar', 'pink', 'Musicians', 'Give your new song a cover, a video and a few clips to share before it comes out.'],
  ['camera', 'sky', 'Filmmakers', 'Try out a scene before you shoot it, or tell the whole story here from beginning to end.'],
  ['globe', 'orange', 'Teachers', 'Help a lesson come alive with pictures, narration and short videos your class will remember.'],
];

export const SAMPLES = [
  { id: 'shoot', icon: 'picture', name: 'Product photos', scene: 'city', ask: 'Here’s a photo of our new high-tops. Could you show them in a city at night?', then: 'I love it. Could we have three more, each in a different place?', made: 'A set of four pictures', with: 'Nano Banana 2', credits: 52 },
  { id: 'party', icon: 'heart', name: 'Social video', scene: 'cake', ask: 'We’re a small bakery. Could you make a happy little video for our birthday cakes?', then: 'That’s so sweet. Can the confetti fall a bit slower?', made: 'An 8-second video', with: 'Seedance 2.0 Mini', credits: 109 },
  { id: 'story', icon: 'pen', name: 'Children’s story', scene: 'whale', ask: 'I’m writing a bedtime story about a whale that carries a town on its back.', then: 'She’s perfect. Please use the same whale on the next page.', made: 'A picture for each page', with: 'Nano Banana 2', credits: 13 },
  { id: 'launch', icon: 'spark', name: 'Launch film', scene: 'rocket', ask: 'We’re launching our app on Tuesday. Could you make a rocket taking off, with a countdown?', then: 'Great. Now a tall version for TikTok, please.', made: 'A 5-second video', with: 'Seedance 2.5', credits: 209 },
];

export const STEPS = [
  ['talk', 'Tell your chat', 'Write it the way you’d say it to a friend, and add a photo, a link or a script if you have one.'],
  ['search', 'See the price first', 'We’ll suggest a model and show you what it costs in credits, and nothing starts until you say yes.'],
  ['spark', 'We make it for you', 'Pictures usually arrive quickly, and videos take a little longer. They appear right there in your chat.'],
  ['download', 'Keep it or change it', 'Ask for changes until you’re happy with it, and download it from your chat or your gallery.'],
];
export const PAY = ['Finished pictures, videos, voices and songs', 'Changes you ask for after that'];
export const NO_PAY = ['Anything that fails to finish, since the credits come back to you', 'Having an account, planning and asking for prices', 'A monthly plan, unless you’d like social posting'];

export const VERSUS = [
  ['Accounts to look after', 'One, for every model', 'Often one for each company'],
  ['How you pay', 'Only for what you make', 'Often a monthly plan for each'],
  ['Choosing a model', 'We suggest one, and you decide', 'You try them one by one'],
  ['When a new model comes out', 'You’ll find it here', 'You sign up somewhere new'],
  ['Pictures, video, voice and music', 'All in the same place', 'Usually kept apart'],
  ['Posting to your social pages', 'From the same chat, if you add a plan', 'Usually one more tool'],
];

// What people can add at a time, in dollars. The first is the least they can start with.
export const AMOUNTS = [5, 10, 25, 50];
export const PAID = ['Every model is included', 'You see each price before you say yes', 'Your credits never expire', 'Add more whenever you need them', 'They work the same on every plan'];

// The networks people can post to: the name and its logo.
export const NETWORKS = [['Instagram', 'instagram'], ['TikTok', 'tiktok'], ['YouTube', 'youtube'], ['Facebook', 'facebook'], ['X', 'x'], ['Threads', 'threads'], ['LinkedIn', 'linkedin'], ['Pinterest', 'pinterest'], ['Bluesky', 'bluesky']];
// The plans, by dollars a month. The numbers match packages/contracts/src/social.ts, which a test checks.
export const TIERS = [
  { id: 'basic', name: 'Basic', dollars: 0, about: 'Make anything, and pay as you go', points: [`All ${TOTAL} models and the video editor`, 'Credits from $5', 'Credits roll over to the next month', 'Works in the chat you already use'] },
  { id: 'creator', name: 'Creator', dollars: 29, about: 'Make it, then post it too', points: ['Everything in Basic', '5 connected social accounts', 'Post now or schedule, up to 500 posts a month', 'See how your posts are doing'] },
  { id: 'agency', name: 'Agency', dollars: 59, about: 'For many pages, or many clients', points: ['Everything in Creator', '30 connected social accounts', 'Up to 3,000 posts a month', 'More accounts for $3 a month each'] },
];
// What it is, the model, the credits. One credit is one cent.
export const PRICES = [
  ['A picture', 'Nano Banana 3', 7],
  ['A detailed picture', 'Nano Banana 2', 13],
  ['One minute of speech', 'Eleven v4', 13],
  ['A full song', 'Lyria 4', 18],
  ['A quick 5-second video', 'H3 Max Turbo', 36],
  ['A 5-second video with sound', 'Veo 3.1 Lite', 45],
  ['An 8-second video with sound', 'Seedance 2.0 Mini', 109],
  ['A 5-second video for an ad', 'Seedance 2.5', 209],
];

// One monthly plan from each company, in dollars: the cheapest that makes media for work, paid monthly, without first-month offers.
// Checked on the companies' own pages on PLANS_CHECKED. Look again before changing the date.
export const PLANS_CHECKED = '2026-12-27';
export const PLANS = [
  ['Grok Premium', 'grok', 30],
  ['HeyGen Creator', 'heygen', 29],
  ['ChatGPT Plus', 'openai', 20],
  ['Google AI Pro', 'google', 19.99],
  ['Runway Standard', 'runway', 15],
  ['Dreamina Basic', 'bytedance', 15],
  ['Recraft Basic', 'recraft', 12],
  ['Krea Basic', 'krea', 9],
  ['ElevenLabs Starter', 'elevenlabs', 6],
];
// A small month here: how many of which example in PRICES, and what to call them.
export const MONTH = [
  [40, 'A picture', '40 pictures'],
  [4, 'An 8-second video with sound', 'Four 8-second videos'],
  [3, 'One minute of speech', 'Three minutes of speech'],
  [1, 'A full song', 'One full song'],
];

export const QUESTIONS = [
  ['Which chats does it work in?', 'Libertino works in Claude on every plan, and in Codex, Grok Bot and other apps that can connect to an MCP server. ChatGPT allows it on Business, Enterprise and Edu plans for now. You connect once with your Libertino account, and after that you can simply ask.'],
  ['What can I make with Libertino?', 'You can make pictures, videos, voiceovers, songs and captions, and you can edit the photos and videos you already have. You describe what you’d like in your own words, and we take care of the rest.'],
  ['Do I need to know how to use AI?', 'Not at all. If you can describe your idea to a friend, you can use Libertino. We’ll ask if anything is unclear, and suggest a model that suits it.'],
  ['How do credits work?', 'One credit is worth one cent, so $5 gives you 500 credits, and that’s all you need to start. You’ll always see the price before anything is made, and your credits don’t expire.'],
  ['What if something doesn’t work?', 'If a picture or video fails to finish, your credits come back to you automatically. If it finishes but isn’t what you hoped for, you can ask for changes, which use credits in the same way.'],
  ['Which model should I choose?', 'You don’t have to choose at all, because we’ll suggest one for you. If you have a favorite, you can ask for it by name.'],
  ['Can I use what I make for my business?', 'Yes, in most cases. A few models have their own rules about commercial use, and we’ll let you know before you start if that’s the case.'],
  ['Can it edit videos I already have?', 'Yes. You can bring in your own clips, photos and recordings, and ask for them to be trimmed, joined, captioned or set to music. The edit itself is free once you’ve added credits, and you only pay when a model makes something new.'],
  ['Can it post to my social pages?', 'Yes, with the Creator and Agency plans. You connect your accounts once, and then you can ask your chat to post to Instagram, TikTok, YouTube, Facebook, X, Threads, LinkedIn, Pinterest and Bluesky, now or later. It always shows you the post first. One post on three accounts counts as three. It doesn’t answer messages or comments for you.'],
  ['Do I need a monthly plan?', 'No. Basic costs nothing a month, and you only add credits when you’d like to make something. The monthly plans add social posting, their price doesn’t include credits, and you can cancel them whenever you like.'],
  ['Who can see my work?', 'Your gallery is private to your account. Each finished file has a long, secret link so that your chat can show it, and anyone you give that link to can open it. We don’t use your work to train AI, we delete files after 30 days, and you can delete them sooner whenever you like.'],
  ['Is anything off limits?', 'Libertino is open to most ideas. There are a few firm limits that keep people safe, and you can <a href="/rules">read them on our rules page</a>.'],
];

export const DEEPER = [
  ['lock', 'Privacy', 'Find out what we keep, what we don’t, and who can see your work.', '/privacy'],
  ['shield', 'Rules', 'See what you’re welcome to make and the few things we don’t allow.', '/rules'],
  ['doc', 'Terms', 'Read how credits, payments and refunds work.', '/terms'],
];
