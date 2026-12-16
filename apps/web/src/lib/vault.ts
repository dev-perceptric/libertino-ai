import Dexie, { type Table } from 'dexie';
import type { ChatMessage } from '@libertino/contracts';

export type StoredChat = { id: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessage[] };
export type ChatSummary = { id: string; title: string; updatedAt: number };
export type Vault = {
  listChats(): Promise<ChatSummary[]>;
  getChat(id: string): Promise<StoredChat | null>;
  saveChat(chat: StoredChat): Promise<void>;
  deleteChat(id: string): Promise<void>;
  wipe(): Promise<void>;
};

type KeyRecord = { id: 'device'; key: CryptoKey };
type ChatRecord = { id: string; updatedAt: number; iv: Uint8Array; data: ArrayBuffer };
type SealedBody = Pick<StoredChat, 'title' | 'createdAt' | 'messages'>;

class VaultDb extends Dexie {
  keys!: Table<KeyRecord, string>;
  chats!: Table<ChatRecord, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ keys: '&id', chats: '&id, updatedAt' });
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const openVault = async (dbName = 'libertino'): Promise<Vault> => {
  const db = new VaultDb(dbName);
  await db.open();
  let cachedKey: CryptoKey | null = null;

  // The key is non-extractable: the browser keeps it, our code can only use it.
  const deviceKey = async (): Promise<CryptoKey> => {
    if (cachedKey) return cachedKey;
    const stored = await db.keys.get('device');
    if (stored) return (cachedKey = stored.key);
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await db.keys.put({ id: 'device', key });
    return (cachedKey = key);
  };

  const open = async (rec: ChatRecord): Promise<StoredChat> => {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv as BufferSource }, await deviceKey(), rec.data);
    const body = JSON.parse(decoder.decode(plain)) as SealedBody;
    return { id: rec.id, title: body.title, createdAt: body.createdAt, updatedAt: rec.updatedAt, messages: body.messages };
  };

  return {
    async listChats() {
      const records = await db.chats.orderBy('updatedAt').reverse().toArray();
      const chats = await Promise.all(records.map(open));
      return chats.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
    },
    async getChat(id) {
      const rec = await db.chats.get(id);
      return rec ? open(rec) : null;
    },
    async saveChat(chat) {
      const body: SealedBody = { title: chat.title, createdAt: chat.createdAt, messages: chat.messages };
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(), encoder.encode(JSON.stringify(body)));
      await db.chats.put({ id: chat.id, updatedAt: chat.updatedAt, iv, data });
    },
    async deleteChat(id) {
      await db.chats.delete(id);
    },
    async wipe() {
      await db.transaction('rw', db.chats, db.keys, async () => {
        await db.chats.clear();
        await db.keys.clear();
      });
      cachedKey = null;
    },
  };
};
