import { SITE_URL } from './addresses';
import type { StoredChat, Vault } from './vault';

// The chat used to live on SITE_URL, and browsers keep storage apart per address. A hidden page over there (/move) hands
// the old chats across, one at a time and inside this browser only. A chat is removed from the old address once it has
// been saved here and read back, so nothing is lost halfway and nothing someone deletes later stays behind.

export type OldRequest =
  | { do: 'list' }
  | { do: 'get'; id: string }
  | { do: 'forget'; id: string; updatedAt: number }
  | { do: 'wipe' };
export type OldAnswer<R extends OldRequest> = R extends { do: 'list' } ? string[] : R extends { do: 'get' } ? StoredChat | null : null;
export type AskOld = <R extends OldRequest>(request: R) => Promise<OldAnswer<R>>;

export type ToOld = { libertino: 'ask'; n: number; userId: string; request: OldRequest };
export type FromOld = { libertino: 'ready' } | { libertino: 'answer'; n: number; ok: boolean; value: unknown };

const ANSWER_WITHIN_MS = 20_000;
const LOCK = 'libertino.old-chats';

const connect = async (userId: string, signal: AbortSignal): Promise<{ ask: AskOld; close: () => void }> => {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Older chats';
  frame.src = `${SITE_URL}/move`;
  const waiting = new Map<number, (m: FromOld) => void>();
  const onMessage = (e: MessageEvent<FromOld>) => {
    if (e.origin !== SITE_URL || e.source !== frame.contentWindow) return;
    waiting.get(e.data.libertino === 'answer' ? e.data.n : 0)?.(e.data);
  };
  const close = () => {
    window.removeEventListener('message', onMessage);
    frame.remove();
  };
  const answerTo = (n: number) =>
    new Promise<FromOld>((resolve, reject) => {
      const stop = () => finish(() => reject(new Error('stopped')));
      const timer = setTimeout(() => finish(() => reject(new Error('the old address did not answer'))), ANSWER_WITHIN_MS);
      const finish = (then: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        waiting.delete(n);
        then();
      };
      waiting.set(n, (m) => finish(() => resolve(m)));
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
    });

  window.addEventListener('message', onMessage);
  const ready = answerTo(0);
  document.body.append(frame);
  try {
    await ready;
  } catch (error) {
    close();
    throw error;
  }
  let count = 0;
  const ask = async <R extends OldRequest>(request: R): Promise<OldAnswer<R>> => {
    count += 1;
    const answer = answerTo(count);
    frame.contentWindow?.postMessage({ libertino: 'ask', n: count, userId, request } satisfies ToOld, SITE_URL);
    const m = await answer;
    if (m.libertino !== 'answer' || !m.ok) throw new Error('the old address could not do that');
    return m.value as OldAnswer<R>;
  };
  return { ask, close };
};

export const bringOver = async (ask: AskOld, vault: Vault): Promise<number> => {
  let moved = 0;
  for (const id of await ask({ do: 'list' })) {
    const old = await ask({ do: 'get', id });
    if (!old) continue;
    const here = await vault.getChat(id);
    if (!here || here.updatedAt < old.updatedAt) {
      await vault.saveChat(old);
      if (JSON.stringify(await vault.getChat(id)) !== JSON.stringify(old)) throw new Error('the copy does not match');
      moved += 1;
    }
    await ask({ do: 'forget', id, updatedAt: old.updatedAt });
  }
  return moved;
};

// One tab at a time, so a second tab can't bring back an older copy.
const withOld = async <T>(userId: string, signal: AbortSignal, work: (ask: AskOld) => Promise<T>): Promise<T> =>
  await navigator.locks.request(LOCK, { signal }, async () => {
    const { ask, close } = await connect(userId, signal);
    try {
      return await work(ask);
    } finally {
      close();
    }
  });

export const bringOldChats = (userId: string, vault: Vault, signal: AbortSignal): Promise<number> =>
  withOld(userId, signal, (ask) => bringOver(ask, vault));

export const wipeOldChats = (userId: string): Promise<null> =>
  withOld(userId, new AbortController().signal, (ask) => ask({ do: 'wipe' }));
