// Libertino has two addresses: the homepage and legal pages on one, sign-in and the chat on the other. A browser keeps
// storage apart per address, so the chats belong to APP_URL and nothing on the homepage can reach them.
const local = process.env.NODE_ENV !== 'production';

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? (local ? 'http://libertino.localhost:3000' : 'https://libertino.chat');
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? (local ? 'http://app.libertino.localhost:3000' : 'https://app.libertino.chat');

// On APP_URL. next.config.ts shows the page in src/app/(account)/chat/agent here.
export const CHAT_PATH = '/';
export const STUDIO_PATH = '/studio';
// Sign-in leads to the chat, or to the studio when the address asks for it.
export const STUDIO_LOGIN = '/login?to=studio';
