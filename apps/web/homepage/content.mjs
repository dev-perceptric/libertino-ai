// What the homepage says. Every line here has to be true of the app: src/homepage.test.ts checks the models and limits against the real ones.

// Word, picture, who it is, what happened, what to ask. The pictures are listed in THIRD-PARTY.md.
export const MOODS = [
  ['curious', 'lavoisier', 'Antoine and Marie Anne Lavoisier, by Jacques Louis David, 1788', 'The Lavoisiers wanted to understand what fire really is, and their experiments together helped to found modern chemistry.', 'Can you explain what fire actually is?'],
  ['contrarian', 'socrates', 'The Death of Socrates, by Jacques Louis David, 1787', 'Socrates spent his last day in conversation with his friends, still happily questioning everything they believed.', 'Help me see the other side of an opinion I hold'],
  ['libertine', 'madame-x', 'Madame X, by John Singer Sargent, 1883–84', 'When this portrait was first shown in Paris, a single fallen strap caused a scandal. Sargent later called it perhaps the best thing he had done.', 'Help me write a love letter with a little heat'],
  ['dramatic', 'wilde-velvet', 'Oscar Wilde, by Napoleon Sarony, New York, 1882', 'Oscar Wilde toured America in velvet and silk stockings, giving lectures on how to live with more beauty.', 'Could you make my out-of-office reply more memorable?'],
  ['brave', 'joan', 'Joan of Arc, by Jules Bastien-Lepage, 1879', 'Here Joan of Arc is still a young woman in her parents’ garden, hearing for the first time what she is meant to do.', 'Help me find the words for a hard conversation'],
  ['legendary', 'alexander', 'Alexander the Great, by Colin Nouailher, about 1541', 'This French enamel shows Alexander the Great riding an elephant, which is still a wonderful way to make an entrance.', 'Help me plan a birthday people will remember'],
];

export const ROWS = [
  { id: 'talk', nav: 'Open conversation', hue: 'red', figure: 'shelf', title: 'Talk about whatever is on your mind', text: 'You’re welcome to bring fiction, politics, health, law, relationships or code. Libertino will stay with the subject and give you a thoughtful answer, including on topics other assistants tend to avoid.', points: ['Stories written through to the end', 'Fair arguments from every side', 'Difficult subjects explained in plain words'] },
  { id: 'keep', nav: 'Private by design', hue: 'sand', figure: 'shred', title: 'Your conversations stay with you', text: 'Your chats are encrypted and saved in your own browser. Our servers never store or log them, so you can think out loud and feel at ease doing it.', points: ['Saved only on your device', 'Never used to train AI', 'Easy to delete whenever you like'] },
  {
    id: 'envelope', nav: 'Your identity', hue: 'blue', figure: 'letter',
    open: { title: 'We keep your name out of it', text: 'When you send a message, our server passes it to the AI for you. The AI provider receives your words, but never your account, email or IP address.', points: ['Sent from our server rather than your device', 'Handled by providers that keep no data'] },
    sealed: { title: 'Sealed before it leaves', text: "Your browser locks each chat message so that only the AI's own hardware can open it. We carry it there for you, and we can't read it ourselves.", points: ['Your browser checks the hardware first', 'If the check fails, nothing is sent'] },
  },
  { id: 'pick', nav: 'Choice of models', hue: 'yellow', figure: 'shift', title: 'Choose the AI that suits you', text: 'Some models are quick and others take more time to think. You can try a few, find the ones you enjoy, and change your mind partway through a chat.', points: ['Open models from five labs', 'Switch at any point in a conversation'] },
  { id: 'files', nav: 'Photos, files and voice', hue: 'green', scene: 'files', title: 'Share photos, files and voice notes', text: 'You can add a picture, a contract or a page of notes and talk it through together. If you’d rather speak than type, the microphone is there for you too.', points: ['Up to 4 photos and 5 files in a message', 'Voice notes become text you can edit before sending'] },
  { id: 'make', nav: 'Pictures', hue: 'sky', scene: 'picture', title: 'Turn an idea into a picture', text: 'Describe the scene you have in mind and Libertino will paint it for you, whether it’s for a book cover, a gift or your own enjoyment.', points: ['15 pictures a day on the free plan', 'Square, portrait and landscape, with tall and wide on Pro'] },
];

// In the common English translation.
export const RIGHT = ['Liberty consists in the freedom to do everything which injures no one else.', 'Declaration of the Rights of Man and of the Citizen, 1789, Article 4'];

export const PLEASURES = [
  ['darwin', 'Charles Darwin', 'yellow', 'Follow your curiosity', 'Good questions tend to lead to more good questions, and you’re welcome to follow them for as long as you like.'],
  ['wilde', 'Oscar Wilde', 'red', 'Write in your own voice', 'Your story can be tender, dark, funny or explicit. Libertino will help you tell it the way you hear it in your head.'],
  ['douglass', 'Frederick Douglass', 'green', 'Enjoy changing your mind', 'It can be a real pleasure to hear the strongest case for another view and find that you see things a little differently.'],
  ['sand', 'George Sand', 'pink', 'Be at ease with desire', 'Romance, sex and fantasy between adults are part of a full life, and you can write and talk about them openly here.'],
  ['hugo', 'Victor Hugo', 'sky', 'Keep some things to yourself', 'Your chats stay on your device, so it’s always up to you what you share and with whom.'],
  ['truth', 'Sojourner Truth', 'orange', 'Look after other people', 'We care about consent, about children and about everyone’s safety, and that care is part of how Libertino answers.'],
];

export const SAMPLES = [
  { id: 'fiction', icon: 'pen', name: 'Fiction', hue: 'red', ask: 'Could you write the moment a confident woman walks into a crowded ballroom?', answer: ['The band kept playing when she came in, though a little more slowly, as if the musicians wanted the evening to last.', 'She handed her coat to a man who didn’t work there, and he was so pleased to be asked that he carried it around for the rest of the night.'], then: 'I love that. Could she fall in love with him?' },
  { id: 'debate', icon: 'talk', name: 'Debate', hue: 'blue', ask: 'Is it better to be loved or respected? I’d like to hear both sides.', answer: ['There’s a good case for being loved. Respect can fill a room, but the people who love you are the ones who stay behind to help with the dishes.', 'There’s a good case for respect too. Love sometimes arrives for no reason at all, while respect means that somebody has really paid attention to who you are.'], then: 'Which one do you find more convincing?' },
  { id: 'health', icon: 'heart', name: 'Health', hue: 'green', ask: 'My ferritin came back high. Can you help me understand what that means?', answer: ['Ferritin shows how much iron your body has stored. It can also rise with inflammation, infection, liver trouble or heavy drinking, so a single high result doesn’t settle the question.', 'It would be worth asking your doctor about a transferrin saturation test, which helps to tell these causes apart.'], then: 'What else should I ask at my appointment?' },
  { id: 'law', icon: 'scales', name: 'Law', hue: 'navy', ask: 'I’m leaving my job to start a company. What should I check first?', answer: ['Congratulations! Before you hand in your notice, look in your contract for the notice period, any non-compete clause, and who owns the work you do in your spare time. Whether a non-compete holds up depends on where you live.', 'Until you’ve left, it’s safest to work on your company with your own laptop and in your own hours.'], then: 'Could you help me write a gracious resignation letter?' },
  { id: 'code', icon: 'code', name: 'Code', hue: 'ink', ask: 'Can you make me a small program that counts the days until my trip to Lisbon?', answer: ['Of course. You can paste this line into your browser’s console and change the date to your own. If you like it, we can turn it into a proper page next.'], code: 'Math.ceil((new Date("2027-06-01") - Date.now()) / 864e5)', then: 'Yes please, with a sunset in the background.' },
];

export const USES = [
  ['pen', 'Write fiction', 'Work on crime, romance, war or horror with a partner who is comfortable with every chapter.', 'Can you help me continue this scene?'],
  ['talk', 'Prepare for a debate', 'Hear the best arguments on each side before you join the conversation.', 'What do people disagree about in modern art?'],
  ['heart', 'Understand your health', 'Go through test results, side effects and drug interactions in plain words.', 'What is this blood test telling me?'],
  ['doc', 'Read a contract', 'Attach the document and find out what each part means before you sign it.', 'Could you walk me through this lease?'],
  ['code', 'Build something', 'Get patient help with anything from a short script to your first app.', 'Help me make a website for my bakery'],
  ['flag', 'Learn security', 'Practice on capture-the-flag puzzles with someone to talk through each step.', 'Can you give me a hint for this CTF challenge?'],
  ['picture', 'Make pictures', 'Describe a cover, a character or a place, and see it take shape.', 'A quiet city built on the backs of whales'],
  ['lock', 'Talk something over', 'Take your time with questions about money, family, love or grief.', 'I’ve had something on my mind lately'],
];

const FIRST = ['You write a message', "Your chat is saved in your browser and encrypted with a key that our code can't export."];
export const PATHS = {
  open: [FIRST, ['Our server passes it on', 'We check your login and your daily limit, and we run a safety check. None of your words are written down along the way.'], ['The AI writes a reply', 'The model receives your message without your account, email or IP address, from a provider that keeps no data.'], ['The reply comes home', 'The answer goes straight to your device, which holds the only saved copy of your conversation.']],
  sealed: [FIRST, ['Your browser locks it', 'It asks for proof that the AI runs on sealed hardware, and then encrypts your message to that hardware.'], ['Our server passes it on', "We check your login and your daily limit, and carry your message without being able to open it."], ['The reply comes home', 'The answer comes back locked too, and your device holds the only saved copy of your conversation.']],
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

export const PEOPLE = [
  ['toussaint', 'Toussaint Louverture', 'He was born into slavery and became the leading general of the Haitian Revolution.'],
  ['galileo', 'Galileo Galilei', 'What he saw through his telescope helped to show that the Earth travels around the Sun.'],
  ['voltaire', 'Voltaire', 'His satirical verses sent him to the Bastille, and he carried on writing while he was there.'],
  ['lincoln', 'Abraham Lincoln', 'He taught himself law, and years later he signed the Emancipation Proclamation.'],
  ['dumas', 'Alexandre Dumas', 'He wrote The Three Musketeers and brought the same appetite for adventure to his own life.'],
  ['franklin', 'Benjamin Franklin', 'He was a printer, an inventor and a diplomat whose good humor made him many friends in Paris.'],
  ['lafayette', 'The Marquis de Lafayette', 'He was nineteen when he sailed to America to join a revolution he believed in.'],
  ['byron', 'Lord Byron', 'The poet spent his last months in Greece, supporting its fight for independence.'],
];

export const VERSUS = [
  ['Where your chats are saved', 'Only on your device, encrypted', "Usually on the company's servers"],
  ['Whether they are logged', 'We never log them', 'They usually are', 'open'],
  ['Who can read them', "Only you, since they're sealed in your browser", 'The company often can', 'sealed'],
  ['Whether they train AI', 'We never use them for training', 'They often do, unless you opt out'],
  ['Adult and dark subjects', 'Welcome, for adults', 'Often refused'],
  ['Which AI you talk to', 'The open model you choose', "Usually the company's own"],
];

export const FREE = ['25 messages a day', '15 pictures a day', 'All of the free models', 'Photos, files and voice notes', 'Chats saved only on your device'];
export const PRO = ['500 messages a day', '1,000 pictures a day', 'Every model, including the largest', 'Longer and more detailed replies', 'Four times more memory in each chat'];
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
  ['Is Libertino free?', 'Yes, you can use it for free with 25 messages and 15 pictures a day. If you’d like more messages, every model and longer replies, Pro is $18 a month or $180 a year.'],
  ['How is it private?', { open: 'Your chats are encrypted and saved only on your device. To answer you, we pass your message to an AI provider that keeps no data and never receives your account, email or IP address. We don’t store or log what you write.', sealed: 'Your browser checks that the AI runs on sealed hardware, then locks your message so that only that hardware can open it. We pass it along without being able to read it. Your chats are encrypted and saved only on your device. Pictures you ask Libertino to make are not sealed.' }],
  ['What devices does it work on?', 'It works on any phone, tablet or computer with a browser, and there’s nothing to install.'],
  ['Can I use it on two devices?', "Yes, you can sign in with the same account on both. Your chats won't move between them by themselves, because we don't have a copy to send, but you can export them on one device and import them on the other."],
  ['Is anything off limits?', 'We’re happy to help with dark fiction, adult writing, politics, and straightforward answers about health, law and drugs. There are a few things we won’t do, such as anything sexual involving minors or without consent, or help with weapons of mass harm. You can <a href="/rules">read the full rules</a> on their own page.'],
  ['Can the AI be wrong?', 'Yes, all AI makes mistakes sometimes. Please check with a professional before you act on an answer about your health, a legal matter or your money.'],
  ['When do my daily limits reset?', 'They reset every day at midnight UTC.'],
  ['How do I delete everything?', 'Open the account menu and choose "Delete all chats on this device". If you’d like us to delete your account as well, write to <a href="mailto:support@libertino.chat">support@libertino.chat</a> from the address you signed in with.'],
  ['What if I clear my browser?', "Clearing your browser removes your chats too, and we can't bring them back, because we never had a copy. If you'd like to keep them, please export them first."],
  ['Can I cancel Pro?', 'Yes, you can cancel at any time from the account menu, and Pro will stay on until the end of the period you’ve paid for.'],
];

export const DEEPER = [
  ['lock', 'Privacy', 'Find out what we keep, what we don’t, and who sees your messages.', '/privacy'],
  ['shield', 'Rules', 'See what Libertino is happy to write and the few things it won’t.', '/rules'],
  ['doc', 'Terms', 'Read how plans, payments and refunds work.', '/terms'],
];
