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
// Sign-in leads to the studio page its address names. Only these can be named, so a link can't send people anywhere else.
const AFTER_LOGIN = new Map([['studio', STUDIO_PATH], ['social', SOCIAL_PATH], ['credits', CREDITS_PATH], ['connect', CONNECT_PATH]]);
export const loginFor = (path: string): string => `/login?to=${[...AFTER_LOGIN].find(([, p]) => p === path)?.[0] ?? 'studio'}`;
// While the chat is open, sign-in leads there unless the address names a studio page.
export const afterLogin = (to: string | null | undefined): string => AFTER_LOGIN.get(to ?? '') ?? (CHAT_OPEN ? CHAT_PATH : STUDIO_PATH);
