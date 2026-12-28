// Libertino has two addresses: the homepage and legal pages on one, sign-in and the chat on the other. A browser keeps
// storage apart per address, so the chats belong to APP_URL and nothing on the homepage can reach them.
const local = process.env.NODE_ENV !== 'production';

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? (local ? 'http://libertino.localhost:3000' : 'https://libertino.chat');
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? (local ? 'http://app.libertino.localhost:3000' : 'https://app.libertino.chat');

// The private chat from before the studio is closed. Only its own tests open it.
export const CHAT_OPEN = process.env.NEXT_PUBLIC_CHAT_OPEN === '1';

// On APP_URL. next.config.ts shows the page in src/app/(account)/chat/agent here, or leads to the studio while the chat is closed.
export const CHAT_PATH = '/';
export const STUDIO_PATH = '/studio';
export const SOCIAL_PATH = '/studio/social';
export const CREDITS_PATH = '/studio/credits';
export const CONNECT_PATH = '/studio/connect';
// Sign-in leads to the studio. While the chat is open it leads there, unless the address asks for the studio.
export const STUDIO_LOGIN = '/login?to=studio';
