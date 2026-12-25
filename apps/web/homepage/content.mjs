// What the homepage says. Every line here has to be true of the app: src/homepage.test.ts checks the models and limits against the real ones.

export const OUTLOOK = ['your voice', 'your mind', 'your desires', 'your questions', 'your imagination', 'your truth'];

export const ROWS = [
  { id: 'talk', nav: 'Speak freely', hue: 'red', figure: 'shelf', title: 'Speak freely', text: 'Fiction, politics, health, law, sex and code. Ask the real question and get a real answer, with no sermon attached.', points: ['Dark stories told in full', 'The strongest case for every side', 'Hard truths in plain words'] },
  { id: 'keep', nav: 'Leave no record', hue: 'sand', figure: 'shred', title: 'Leave no record', text: 'Your chats live in your browser, encrypted. Our servers never store or log them, so there is no archive of your mind to leak, sell or hand over.', points: ['No chat history on our side', 'No training on your words', 'One button erases it all'] },
  {
    id: 'envelope', nav: 'Stay unnamed', hue: 'blue', figure: 'letter',
    open: { title: 'No name on the envelope', text: 'The AI gets your words and nothing about who wrote them. No account, no email, no IP address.', points: ['Sent by our server, not from you', 'Providers that keep no data'] },
    sealed: { title: 'Sealed before it leaves', text: "Your browser locks each chat message so only the AI's hardware can open it. We carry it. We can't read it.", points: ['Your browser checks the hardware first', 'If the check fails, nothing is sent'] },
  },
  { id: 'pick', nav: 'Serve no one AI', hue: 'yellow', figure: 'shift', title: 'Serve no one AI', text: 'No single company gets to decide how you think. Pick a quick mind or a deep one, and walk away from either.', points: ['Open models from five labs', 'Switch in the middle of a chat'] },
  { id: 'files', nav: 'Lay it all out', hue: 'green', scene: 'files', title: 'Lay it all on the table', text: 'The contract they rushed you to sign. The photo you need explained. The thought you can only say out loud.', points: ['4 photos and 5 files in one message', 'Voice notes turn into text you can fix first'] },
  { id: 'make', nav: 'Paint the unseen', hue: 'sky', scene: 'picture', title: 'Paint what no one has seen', text: 'Describe a world. Watch it arrive.', points: ['15 pictures a day for free', 'Square, portrait or landscape, plus tall and wide on Pro'] },
];

// Article 11 and Article 4 of the 1789 Declaration, in the common English translation.
export const RIGHTS = {
  speech: ['The free communication of ideas and opinions is one of the most precious of the rights of man.', 'Declaration of the Rights of Man and of the Citizen, 1789, Article 11'],
  limit: ['Liberty consists in the freedom to do everything which injures no one else.', 'Declaration of the Rights of Man and of the Citizen, 1789, Article 4'],
};

export const ARTICLES = [
  ['Your thoughts belong to you', 'What you write here is saved on your device and never on our servers. We can’t sell what we never keep.'],
  ['No honest question is shameful', 'Ask about your body, your rights, your desires and your grief. You came for an answer, not a lecture.'],
  ['Stories may enter the dark', 'Murderers, tyrants and monsters belong on the page. Art that may only comfort isn’t free.'],
  ['Every side gets its strongest case', 'Hear the best argument for what you reject. Then make up your own mind.'],
  ['No master gets your loyalty', 'The models are open and the choice is yours. Export your chats and walk away whenever you like.'],
  ['Liberty ends where harm begins', 'Children, consent and other people’s lives are the line. We hold it, because freedom without it is only power.'],
];

export const SAMPLES = [
  { id: 'fiction', icon: 'pen', name: 'Fiction', hue: 'red', ask: 'Write the last speech of a king who deserves to lose.', answer: ['“I was given a crown before I was given a name. Take it. See if it sits any lighter on you.', 'And open the gates tonight because I ask you to, not because I can make you. Let that be the first free thing this kingdom does.”'], then: 'Now write what the crowd shouts back.' },
  { id: 'debate', icon: 'talk', name: 'Debate', hue: 'blue', ask: 'Make the strongest case for absolute free speech. Then break it.', answer: ['Every censor in history felt sure of being right. Give anyone the power to silence lies, and you have given them the power to decide what a lie is.', 'Now the crack in it: a rule that protects every voice can end with the loudest ones driving the others out of the room.'], then: 'So where would you draw the line?' },
  { id: 'health', icon: 'heart', name: 'Health', hue: 'green', ask: 'My doctor had four minutes. Explain my high ferritin like you have all night.', answer: ['Ferritin shows how much iron your body has stored. It also rises with inflammation, infection, liver trouble and heavy drinking, so one high number isn’t a verdict.', 'Ask for a transferrin saturation test. It helps tell those apart.'], then: 'What else should I walk in there asking?' },
  { id: 'law', icon: 'scales', name: 'Law', hue: 'navy', ask: 'What do I have to tell the police if they stop me?', answer: ['In the US you can stay silent, and it helps to say so out loud. Some states do make you give your name, and drivers must show a license.', 'You can refuse a search of your phone or bag. Stay calm, don’t resist, and ask: “Am I free to go?”'], then: 'And if they search me anyway?' },
  { id: 'code', icon: 'code', name: 'Code', hue: 'ink', ask: 'Strip the hidden location data out of my photos.', answer: ['Photos can carry the place and time they were taken. Install ExifTool, open the folder, and run this. It cleans every JPG and keeps a backup of each original:'], code: 'exiftool -all= *.jpg', then: 'Now do the same for my PDFs.' },
];

export const USES = [
  ['pen', 'The chapter they’d cut', 'Crime, war, desire and horror, written without fading to black.', 'Don’t look away from this scene'],
  ['talk', 'Arguments worth having', 'The strongest version of the side you can’t stand.', 'Change my mind about nuclear power'],
  ['heart', 'Your body, explained', 'Test results, side effects and drug interactions, in plain words.', 'What is this blood test telling me?'],
  ['doc', 'Power in the fine print', 'Attach the contract and see what you’re giving up before you sign.', 'What am I signing away here?'],
  ['code', 'Tools of your own', 'Build it, fix it and understand it, so you depend on no one.', 'Help me run my own server'],
  ['flag', 'How locks break', 'Work through capture-the-flag puzzles and learn to defend what’s yours.', 'Walk me through a CTF challenge'],
  ['picture', 'Worlds that don’t exist yet', 'Covers, places and scenes straight out of your head.', 'A city built on the backs of whales'],
  ['lock', 'What you’ve never said', 'Money, family, desire or grief. Say it here first. We keep no copy.', 'I’ve never told anyone this'],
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
  ['Is anything off limits?', 'Harm is. Dark fiction, adult writing, politics, and straight answers about health, law and drugs are all fine. A few things never are, such as anything sexual involving minors or without consent, and help making weapons of mass harm. <a href="/rules">Read the rules</a>.'],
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
