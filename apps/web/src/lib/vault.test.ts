import 'fake-indexeddb/auto';
import { it, expect } from 'vitest';
import Dexie from 'dexie';
import { openVault, type StoredChat } from './vault';

const chat = (id: string, text: string, updatedAt = 1000): StoredChat => ({
  id,
  title: `Chat ${id}`,
  createdAt: 500,
  updatedAt,
  messages: [{ role: 'user', content: text }, { role: 'assistant', content: `re: ${text}` }],
});

const rawDb = (name: string) => {
  const db = new Dexie(name);
  db.version(1).stores({ keys: '&id', chats: '&id, updatedAt' });
  return db;
};
const rawRecord = async (name: string, id: string) => {
  const db = rawDb(name);
  const rec = await db.table('chats').get(id);
  db.close();
  return rec;
};
const rawKey = async (name: string): Promise<CryptoKey> => {
  const db = rawDb(name);
  const rec = await db.table('keys').get('device');
  db.close();
  return rec?.key;
};

it('round-trips a chat', async () => {
  const v = await openVault('t1');
  await v.saveChat(chat('c1', 'hello'));
  expect(await v.getChat('c1')).toEqual(chat('c1', 'hello'));
  expect(await v.getChat('missing')).toBeNull();
});

it('stores ciphertext only (canary not in raw record)', async () => {
  const v = await openVault('t2');
  await v.saveChat(chat('c1', 'CANARY-VAULT-9031'));
  const raw = await rawRecord('t2', 'c1');
  expect(raw.data).toBeInstanceOf(ArrayBuffer);
  expect(Buffer.from(raw.data).toString('latin1')).not.toContain('CANARY-VAULT-9031');
  expect(JSON.stringify(raw)).not.toContain('CANARY-VAULT-9031');
  expect(Object.keys(raw).sort()).toEqual(['data', 'id', 'iv', 'updatedAt']);
});

it('uses a fresh IV on every save', async () => {
  const v = await openVault('t3');
  await v.saveChat(chat('c1', 'a'));
  const iv1 = (await rawRecord('t3', 'c1')).iv;
  await v.saveChat(chat('c1', 'b'));
  const iv2 = (await rawRecord('t3', 'c1')).iv;
  expect(iv1).toHaveLength(12);
  expect(Buffer.from(iv1).equals(Buffer.from(iv2))).toBe(false);
});

it('device key cannot be exported and is reused across opens', async () => {
  await openVault('t4');
  const key = await rawKey('t4');
  await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  const v = await openVault('t4');
  await v.saveChat(chat('c1', 'x'));
  const again = await openVault('t4');
  expect(await again.getChat('c1')).toEqual(chat('c1', 'x'));
});

it('wipe removes chats and key; listChats sorts newest first', async () => {
  const v = await openVault('t5');
  await v.saveChat(chat('old', 'a', 1000));
  await v.saveChat(chat('new', 'b', 3000));
  await v.saveChat(chat('mid', 'c', 2000));
  expect(await v.listChats()).toEqual([
    { id: 'new', title: 'Chat new', updatedAt: 3000 },
    { id: 'mid', title: 'Chat mid', updatedAt: 2000 },
    { id: 'old', title: 'Chat old', updatedAt: 1000 },
  ]);
  await v.deleteChat('mid');
  expect((await v.listChats()).map((c) => c.id)).toEqual(['new', 'old']);
  await v.wipe();
  expect(await rawKey('t5')).toBeUndefined();
  expect(await rawRecord('t5', 'new')).toBeUndefined();
});
