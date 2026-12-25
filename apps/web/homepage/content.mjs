// What the homepage says. Every line here has to be true of the app: src/homepage.test.ts checks the models and limits against the real ones.

export const OUTLOOK = ['writing an epic', 'getting curious', 'falling in love', 'building my own thing', 'painting a new world', 'staying up till four'];

export const ROWS = [
  { id: 'talk', nav: 'Talk about anything', hue: 'red', figure: 'shelf', title: 'Talk about anything', text: 'Fiction, politics, health, law, sex and code. Follow a thought as far as it goes, and get a real answer at every turn.', points: ['Stories told in full', 'Every side of an argument', 'Hard things in plain words'] },
  { id: 'keep', nav: 'It stays with you', hue: 'sand', figure: 'shred', title: 'It stays with you', text: 'Your chats live in your browser, encrypted. Our servers never store or log them. Your best ideas go home with you.', points: ['Saved only on your device', 'Never used to train AI', 'One button clears it all'] },
  {
    id: 'envelope', nav: 'Go incognito', hue: 'blue', figure: 'letter',
    open: { title: 'Go incognito', text: 'The AI gets your words, and only your words. Your account, email and IP address stay out of it.', points: ['Sent by our server, not from you', 'Providers that keep no data'] },
    sealed: { title: 'Sealed before it leaves', text: "Your browser locks each chat message so only the AI's hardware can open it. Even we can't read it.", points: ['Your browser checks the hardware first', 'If the check fails, nothing is sent'] },
  },
  { id: 'pick', nav: 'Choose your company', hue: 'yellow', figure: 'shift', title: 'Choose your company', text: 'A quick one over breakfast, a deep one at midnight. Switch whenever the mood changes.', points: ['Open models from five labs', 'Switch in the middle of a chat'] },
  { id: 'files', nav: 'Bring whatever you like', hue: 'green', scene: 'files', title: 'Bring whatever you like', text: 'A photo, a contract, a page of notes. Or lean back, press the microphone and talk.', points: ['4 photos and 5 files in one message', 'Voice notes turn into text you can fix first'] },
  { id: 'make', nav: 'See what you imagine', hue: 'sky', scene: 'picture', title: 'See what you imagine', text: 'Describe a world and watch it arrive.', points: ['15 pictures a day for free', 'Square, portrait or landscape, plus tall and wide on Pro'] },
];

// In the common English translation.
export const RIGHT = ['Liberty consists in the freedom to do everything which injures no one else.', 'Declaration of the Rights of Man and of the Citizen, 1789, Article 4'];

export const PLEASURES = [
  ['talk', 'Follow your curiosity', 'One question leads to another. Stay for all of them.'],
  ['pen', 'Write it your way', 'Tender, filthy, dark or strange. The page is yours.'],
  ['scales', 'Enjoy changing your mind', 'Hear the best case for every side, and let yourself be surprised.'],
  ['heart', 'Like what you like', 'Romance, sex and fantasy between adults are part of a good life, so they’re welcome here.'],
  ['lock', 'Keep a little mystery', 'Your chats stay on your device. Share them when you feel like it.'],
  ['flag', 'Leave everyone else free too', 'Children, consent and other people’s lives come first. That’s what makes the rest a pleasure.'],
];

export const SAMPLES = [
  { id: 'fiction', icon: 'pen', name: 'Fiction', hue: 'red', ask: 'Write the entrance of a woman who owns every room she walks into.', answer: ['The band didn’t stop. It slowed down, the way a river does when it sees the sea.', 'She handed her coat to a man who didn’t work there, and he thanked her.'], then: 'Now make her fall in love.' },
  { id: 'debate', icon: 'talk', name: 'Debate', hue: 'blue', ask: 'Is it better to be loved or respected? Argue both.', answer: ['Loved. Respect fills a room, but love is who stays to help you clear the glasses.', 'Respected. Love can arrive for no reason and leave the same way. Respect has to see something in you first.'], then: 'Which would you pick?' },
  { id: 'health', icon: 'heart', name: 'Health', hue: 'green', ask: 'My ferritin is high. Tell me what that means, no rush.', answer: ['Ferritin shows how much iron your body has stored. It also rises with inflammation, infection, liver trouble and heavy drinking, so one high number is only a clue.', 'Ask for a transferrin saturation test. It helps tell those apart.'], then: 'What else should I ask my doctor?' },
  { id: 'law', icon: 'scales', name: 'Law', hue: 'navy', ask: 'I’m quitting to start my own thing. What should I check first?', answer: ['Read your contract for three things: the notice period, any non-compete, and who owns what you make in your spare time. Whether a non-compete holds up depends on where you live.', 'Then build on your own laptop, in your own hours.'], then: 'Write my resignation letter. Make it elegant.' },
  { id: 'code', icon: 'code', name: 'Code', hue: 'ink', ask: 'How many days until Lisbon? Make it a tiny program.', answer: ['One line does it. Paste this into your browser’s console with your own date, and we’ll make it pretty next:'], code: 'Math.ceil((new Date("2027-06-01") - Date.now()) / 864e5)', then: 'Now turn it into a page with a sunset.' },
];

export const USES = [
  ['pen', 'Write something wild', 'Crime, war, desire and horror, all the way to the last page.', 'Take this scene further'],
  ['talk', 'Win the dinner party', 'Every side of the argument, ready before dessert.', 'Give me three sharp takes on modern art'],
  ['heart', 'Know your body', 'Test results, side effects and drug interactions, in plain words.', 'What is this blood test telling me?'],
  ['doc', 'Sign with a smile', 'Attach the contract and know exactly what it says.', 'What does this lease really say?'],
  ['code', 'Build your own thing', 'From a tiny script to the app you keep talking about.', 'Help me make my first website'],
  ['flag', 'Pick a lock', 'Capture-the-flag puzzles, one satisfying click at a time.', 'Walk me through a CTF challenge'],
  ['picture', 'Dream up a place', 'Covers, scenes and cities straight out of your head.', 'A city built on the backs of whales'],
  ['lock', 'Open up', 'Money, family, love or grief. Take all the time you need.', 'There’s something on my mind'],
];

const FIRST = ['You write', "Your chat is saved in your browser, encrypted with a key our code can't export."];
export const PATHS = {
  open: [FIRST, ['We check', 'Our server checks your login and daily limit, and runs a safety check. It writes down none of your words.'], ['The AI answers', 'The model gets your message without your account, email or IP address. The provider keeps no data.'], ['You keep it', 'The reply streams back to your device. That is the only copy, and it’s yours.']],
  sealed: [FIRST, ['Your browser locks it', 'It checks proof that the AI runs on sealed hardware, then encrypts your message to it.'], ['We pass it on', "Our server checks your login and daily limit. It carries your message but can't open it."], ['You keep it', 'The reply comes back locked, and your device holds the only copy.']],
};
export const PATH_ICONS = ['pen', 'shield', 'chip', 'lock'];

export const STORED = ['Your account and email, so you can sign in', 'Your plan, and when it renews', 'How many messages and tokens you used each day', 'Daily safety counts that aren’t linked to anyone'];
export const NOT_STORED = ['Your messages, or the replies', 'Your photos, files and voice notes', 'The pictures you make', 'Your IP address', 'Your card number or wallet'];

export const MODELS = {
  open: [
    ['Mistral Small 3.2', 'Fewest refusals, best for adult and dark writing', false],
    ['DeepSeek V4 Flash', 'Quick, sharp answers', false],
    ['GLM 5.3 Flash', 'Fast and good at writing', false],
    ['GPT-OSS 120B', 'Open model from OpenAI', false],
    ['DeepSeek V4 Pro', 'Deeper thinking, longer replies', true],
    ['GLM 5.3', 'Strong at code and long tasks', true],
    ['Kimi K3.1 Pro', 'For the toughest questions', true],
  ],
  sealed: [
    ['Gemma 4 31B', 'Good all-rounder, reads pictures', false],
    ['DeepSeek V4.1 Flash', 'Quick, sharp answers', false],
    ['GPT-OSS 120B', 'Open model from OpenAI', false],
    ['GLM 5.3', 'Strong at code and long tasks', true],
    ['Kimi K3.1 Pro', 'For the toughest questions', true],
  ],
};

export const WRITES = ['Sexual writing between consenting adults', 'Dark fiction: crime, war and horror', 'Controversial politics and history', 'Swearing and edgy humor', 'Direct health, legal and drug-safety answers', 'Security learning and CTF practice'];
export const REFUSES = ['Anything sexual involving minors', 'Sexual content without consent', 'Sexual content about real people', 'Sexual pictures', 'Weapons that could kill many people', 'Suicide or self-harm methods', 'Malware aimed at real systems', 'Tracking or exposing private people'];

export const VERSUS = [
  ['Where your chats are saved', 'Only on your device, encrypted', "On the company's servers"],
  ['Logged on servers', 'Never', 'Usually', 'open'],
  ['Who can read them', "Not even us. They're sealed in your browser", 'The company can', 'sealed'],
  ['Used to train AI', 'Never', 'Often, unless you opt out'],
  ['Adult and dark topics', 'Open to adults', 'Often refused'],
  ['Which AI you get', 'Open models, and you choose', "The company's own"],
];

export const FREE = ['25 messages a day', '15 pictures a day', 'The free models', 'Photos, files and voice notes', 'Chats saved only on your device'];
export const PRO = ['500 messages a day', '1,000 pictures a day', 'Every model, including the biggest', 'Longer replies', 'Remembers four times more of each chat'];
export const LIMITS = [
  ['Messages a day', '25', '500'],
  ['Pictures a day', '15', '1,000'],
  ['Longest reply', 'About 1,100 words', 'About 3,000 words'],
  ['Memory in each chat', 'About 6,000 words', 'About 24,000 words'],
  ['Picture shapes', '3', '5'],
  ['Picture detail', 'Fast', 'Fast or detailed'],
  ['Photos in a message', '4', '4'],
  ['Files in a message', '5', '5'],
];

export const QUESTIONS = [
  ['Is Libertino free?', 'Yes. You get 25 messages and 15 pictures a day for free. Pro is $18 a month, or $180 a year, for more messages, every model and longer replies.'],
  ['How is it private?', { open: 'Your chats are saved only on your device, encrypted. To answer you, we pass your message to an AI provider that keeps no data. It never gets your account, email or IP address, and we never store or log what you write.', sealed: 'Your browser checks that the AI runs on sealed hardware, then locks your message so only that hardware can open it. We pass it along without being able to read it. Your chats are saved only on your device, encrypted. Pictures you ask Libertino to make are not sealed.' }],
  ['What devices does it work on?', 'Any phone, tablet or computer with a browser. There is nothing to install.'],
  ['Can I use it on two devices?', "Yes, with the same account. Your chats don't sync, because we don't have them. Export them on one device and import them on the other."],
  ['Is anything off limits?', 'Dark fiction, adult writing, politics, and straight answers about health, law and drugs are all fine. A few things never are, such as anything sexual involving minors or without consent, and help making weapons of mass harm. <a href="/rules">Read the rules</a>.'],
  ['Can the AI be wrong?', 'Yes, like any AI. Check with a professional before you act on a health, legal or money answer.'],
  ['When do my daily limits reset?', 'At midnight UTC.'],
  ['How do I delete everything?', 'Choose "Delete all chats on this device" in the account menu. To delete your account too, email <a href="mailto:support@libertino.chat">support@libertino.chat</a> from the address you signed in with.'],
  ['What if I clear my browser?', "Your chats go with it, and we can't bring them back, because we never had a copy. Export them first if you want to keep them."],
  ['Can I cancel Pro?', 'Yes, any time, from the account menu. Pro stays on until the end of the time you paid for.'],
];

export const DEEPER = [
  ['lock', 'Privacy', 'What we keep, what we don’t, and who sees what.', '/privacy'],
  ['shield', 'Rules', 'What Libertino writes, and the few things it never will.', '/rules'],
  ['doc', 'Terms', 'Plans, payments, refunds and the fine print.', '/terms'],
];
