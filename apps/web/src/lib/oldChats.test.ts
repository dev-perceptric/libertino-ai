import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { bringOver, type AskOld, type OldRequest } from './oldChats';
import { answerOld } from './oldChatsHost';
import { openVault, vaultName, type StoredChat } from './vault';

const chat = (id: string, text: string, updatedAt = 1000): StoredChat => ({
  id, title: `Chat ${id}`, createdAt: 500, updatedAt, messages: [{ role: 'user', content: text }],
});

const start = async (user: string, old: StoredChat[]) => {
  const before = await openVault(vaultName(user));
  for (const c of old) await before.saveChat(c);
  const ask = ((request: OldRequest) => answerOld(user, request)) as AskOld;
  return { before, now: await openVault(`${user}:new`), ask };
};

it('brings every chat over, then clears the old address', async () => {
  const { before, now, ask } = await start('u1', [chat('a', 'one'), chat('b', 'two', 2000)]);
  expect(await bringOver(ask, now)).toBe(2);
  expect(await now.getChat('a')).toEqual(chat('a', 'one'));
  expect((await now.listChats()).map((c) => c.id)).toEqual(['b', 'a']);
  expect(await before.listChats()).toEqual([]);
  expect(await bringOver(ask, now)).toBe(0);
});

it('never replaces a newer chat with an older copy, but takes a newer one', async () => {
  const { before, now, ask } = await start('u2', [chat('a', 'old'), chat('b', 'newer', 3000)]);
  await now.saveChat(chat('a', 'continued here', 2000));
  await now.saveChat(chat('b', 'older', 1000));
  expect(await bringOver(ask, now)).toBe(1);
  expect((await now.getChat('a'))?.messages[0].content).toBe('continued here');
  expect((await now.getChat('b'))?.messages[0].content).toBe('newer');
  expect(await before.listChats()).toEqual([]);
});

it('keeps the old copy when saving here fails, and finishes on the next visit', async () => {
  const { before, now, ask } = await start('u3', [chat('a', 'one'), chat('b', 'two', 2000)]);
  const full = { ...now, saveChat: async (c: StoredChat) => (c.id === 'a' ? Promise.reject(new Error('full')) : now.saveChat(c)) };
  await expect(bringOver(ask, full)).rejects.toThrow('full');
  expect((await before.listChats()).map((c) => c.id)).toEqual(['a']);
  expect(await bringOver(ask, now)).toBe(1);
  expect(await now.listChats()).toHaveLength(2);
});

it('leaves a chat that changed after it was copied', async () => {
  const { before, ask } = await start('u4', [chat('a', 'one')]);
  await before.saveChat(chat('a', 'one more', 5000));
  await ask({ do: 'forget', id: 'a', updatedAt: 1000 });
  expect(await before.listChats()).toHaveLength(1);
});

it('keeps accounts apart, wipes on request, and makes nothing for someone new', async () => {
  const { before } = await start('u5', [chat('a', 'one')]);
  expect(await answerOld('someone-else', { do: 'list' })).toEqual([]);
  expect(await Dexie.exists(vaultName('someone-else'))).toBe(false);
  await answerOld('u5', { do: 'wipe' });
  expect(await before.listChats()).toEqual([]);
});
