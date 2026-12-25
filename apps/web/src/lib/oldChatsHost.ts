import Dexie from 'dexie';
import { APP_URL } from './addresses';
import type { FromOld, OldRequest, ToOld } from './oldChats';
import { openVault, vaultName } from './vault';

// The old address's side of oldChats.ts. It answers the chat's own address and nobody else.

export const answerOld = async (userId: string, request: OldRequest): Promise<unknown> => {
  // Opening a vault creates it, so look first: most people never had one here.
  if (!(await Dexie.exists(vaultName(userId)))) return request.do === 'list' ? [] : null;
  const vault = await openVault(vaultName(userId));
  if (request.do === 'list') return (await vault.listChats()).map((c) => c.id);
  if (request.do === 'get') return vault.getChat(request.id);
  if (request.do === 'wipe') await vault.wipe();
  // Someone may have added to the chat in an old tab since it was copied. Then it stays for the next visit.
  if (request.do === 'forget' && (await vault.getChat(request.id))?.updatedAt === request.updatedAt) await vault.deleteChat(request.id);
  return null;
};

export const hostOldChats = (): (() => void) => {
  if (window.parent === window) return () => {};
  const say = (m: FromOld) => window.parent.postMessage(m, APP_URL);
  const onMessage = async (e: MessageEvent<ToOld>) => {
    if (e.origin !== APP_URL || e.source !== window.parent || e.data?.libertino !== 'ask') return;
    const { n, userId, request } = e.data;
    try {
      say({ libertino: 'answer', n, ok: true, value: await answerOld(userId, request) });
    } catch {
      say({ libertino: 'answer', n, ok: false, value: null });
    }
  };
  window.addEventListener('message', onMessage);
  say({ libertino: 'ready' });
  return () => window.removeEventListener('message', onMessage);
};
