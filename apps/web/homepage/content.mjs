// What the homepage says. Every line here has to be true of the app: src/homepage.test.ts checks the models and limits against the real ones.

export const OUTLOOK = ['first drafts', 'bad ideas', 'hot takes', 'love letters', 'odd symptoms', '2 a.m. thoughts'];

export const ROWS = [
  { id: 'talk', nav: 'Any topic', hue: 'red', figure: 'shelf', title: 'Talk about anything', text: 'Fiction, politics, health, law, sex and code. You get a straight answer, with no lecture before it.', points: ['Dark scenes written in full', 'Both sides of an argument', 'Plain words for hard subjects'] },
  { id: 'keep', nav: 'Nothing kept', hue: 'sand', figure: 'shred', title: 'We keep nothing you say', text: 'Chats are saved only in your browser, encrypted. Our servers never store or log them.', points: ['No chat history on our side', 'No training on your words', 'One button deletes it all'] },
  {
    id: 'envelope', nav: 'No name attached', hue: 'blue', figure: 'letter',
    open: { title: 'No name on the envelope', text: 'The AI gets your message. It never gets your account, email or IP address.', points: ['Sent by our server, not from you', 'Providers that keep no data'] },
    sealed: { title: 'Sealed before it leaves', text: "Your browser locks each chat message so only the AI's hardware can open it. We can't read it.", points: ['Your browser checks the hardware first', 'If the check fails, nothing is sent'] },
  },
  { id: 'pick', nav: 'Your choice of AI', hue: 'yellow', figure: 'shift', title: 'Pick your model', text: 'Quick ones for everyday chat, bigger ones for hard problems. Switch whenever you like.', points: ['Open models from five labs', 'Switch in the middle of a chat'] },
  { id: 'files', nav: 'Photos, files, voice', hue: 'green', scene: 'files', title: 'Show it, or say it out loud', text: 'Drop in a photo, a contract or a page of notes. Or press the microphone and talk.', points: ['4 photos and 5 files in one message', 'Voice notes turn into text you can fix first'] },
  { id: 'make', nav: 'Pictures', hue: 'sky', scene: 'picture', title: 'Make pictures from words', text: 'Describe it, pick a shape and download the result.', points: ['15 a day for free', 'Square, portrait or landscape, plus tall and wide on Pro'] },
];

export const SAMPLES = [
  { id: 'fiction', icon: 'pen', name: 'Fiction', hue: 'red', ask: 'Write the opening of a noir story where the detective is the killer.', answer: ['The rain hid the blood on my coat, which helped, since I was the one they would send to find the body.', 'I lit a cigarette, waited eleven minutes, and called it in.'], then: 'Now make me like him.' },
  { id: 'debate', icon: 'talk', name: 'Debate', hue: 'blue', ask: 'Give me the best case for and against rent control.', answer: ["For: it keeps people in their homes. A family isn't pushed out because the street got popular.", 'Against: over time it shrinks supply. Some owners sell or stop repairing, and newcomers pay more.'], then: 'Which side has better evidence?' },
  { id: 'health', icon: 'heart', name: 'Health', hue: 'green', ask: 'My ferritin came back high. What does that mean?', answer: ['Ferritin shows how much iron your body has stored. It also rises with inflammation, infection, liver trouble and heavy drinking.', 'Ask your doctor about a transferrin saturation test. It helps tell those apart.'], then: 'What should I ask at the appointment?' },
  { id: 'law', icon: 'scales', name: 'Law', hue: 'navy', ask: 'Can my landlord walk in without asking?', answer: ['In most US states, not for a routine visit. Many require notice, often 24 hours, except in an emergency.', 'Check your lease and your state’s rule. If it keeps happening, write down the dates and object in writing.'], then: 'Draft that letter for me.' },
  { id: 'code', icon: 'code', name: 'Code', hue: 'ink', ask: 'Why does this return undefined?', askCode: 'const f = () => { name: "Ada" }', answer: ['Those braces are read as a function body, not an object, so nothing is returned.', 'Wrap the object in parentheses:'], code: 'const f = () => ({ name: "Ada" })', then: 'Explain it like I’m new to this.' },
];

export const USES = [
  ['pen', 'Fiction with teeth', 'Crime, war, horror and adult scenes, without fading to black.', 'Write a dark crime story'],
  ['talk', 'Both sides of anything', 'Politics, history and hot takes, with the strongest version of each side.', 'Argue both sides of a hot take'],
  ['heart', 'Health questions', 'Test results, side effects and drug interactions, in plain words.', 'Explain a drug interaction'],
  ['doc', 'Leases and contracts', 'Attach the PDF and find out what it means before you sign.', 'What am I agreeing to here?'],
  ['code', 'Code that works', 'Paste the bug or attach the file, then copy the fix with one click.', 'Fix my code'],
  ['flag', 'Security practice', 'Work through capture-the-flag puzzles and learn how attacks work.', 'Walk me through a CTF challenge'],
  ['picture', 'Quick pictures', 'Covers, scenes, moods and jokes for the group chat.', 'A fox reading in a neon diner'],
  ['lock', 'Things you keep quiet', 'Money, family, sex or grief, without anyone else reading along.', 'I need to talk something through'],
];

const FIRST = ['You write', "Your chat is saved in your browser, encrypted with a key our code can't export."];
export const PATHS = {
  open: [FIRST, ['We check', 'Our server checks your login and daily limit, and runs a safety check. It writes down none of your words.'], ['The AI answers', 'The model gets your message without your account, email or IP address. The provider keeps no data.'], ['You keep it', 'The reply streams back to your device. That is the only copy.']],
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
