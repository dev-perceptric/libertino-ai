/** The chat with our team, through MagpieReply. It loads the first time someone opens it, or on the next visit for
 *  someone who has chatted here before, so their answer is waiting. Nobody else gets a cookie or an extra download. */
const BASE = 'https://app.magpiereply.com';
const TOKEN = 'wSZHNZAZ2Up9YkS31AUzQBey';
const EMAIL = 'support@libertino.chat';

type Chat = { toggle: (state: 'open' | 'close') => void };
type ChatWindow = Window & { chatwootSettings?: object; chatwootSDK?: { run: (o: { websiteToken: string; baseUrl: string }) => void }; $chatwoot?: Chat };

let loading: Promise<Chat> | null = null;

function load(): Promise<Chat> {
  loading ??= new Promise<Chat>((resolve, reject) => {
    const w = window as ChatWindow;
    w.chatwootSettings = { position: 'right', type: 'standard', hideMessageBubble: true };
    w.addEventListener('chatwoot:ready', () => resolve(w.$chatwoot!), { once: true });
    const script = document.createElement('script');
    script.src = `${BASE}/packs/js/sdk.js`;
    script.async = true;
    script.onload = () => w.chatwootSDK!.run({ websiteToken: TOKEN, baseUrl: BASE });
    script.onerror = () => {
      loading = null;
      reject(new Error("The chat didn't load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Opens the chat. If it can't load, it starts an email to us instead. */
export async function openSupportChat() {
  try {
    (await load()).toggle('open');
  } catch {
    window.location.href = `mailto:${EMAIL}`;
  }
}

/** Brings back a chat started on an earlier visit, closed, so a new answer shows. */
export function resumeSupportChat() {
  if (/(?:^|; )cw_conversation=/.test(document.cookie)) load().catch(() => undefined);
}
