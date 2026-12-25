import Dexie, { type Table } from 'dexie';
import type { StoredMessage } from './attachments';

export type StoredChat = { id: string; title: string; createdAt: number; updatedAt: number; messages: StoredMessage[] };
export type ChatSummary = { id: string; title: string; updatedAt: number };
export type Vault = {
  listChats(): Promise<ChatSummary[]>;
  getChat(id: string): Promise<StoredChat | null>;
  saveChat(chat: StoredChat): Promise<void>;
  deleteChat(id: string): Promise<void>;
  renameChat(id: string, title: string): Promise<void>;
  exportAll(): Promise<StoredChat[]>;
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

const KEY_BITS = 256;
const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Two people on one browser each get their own.
export const vaultName = (userId: string) => `libertino:${userId}`;

export const openVault = async (dbName = 'libertino'): Promise<Vault> => {
  const db = new VaultDb(dbName);
  await db.open();
  // The key is non-extractable: the browser keeps it, our code can only use it.
  // It is read from the database every time (no cache), so a wipe in another tab is seen at once.
  // `add` refuses a second key, so two tabs racing on first use end up sharing the first one.
  const deviceKey = async (): Promise<CryptoKey> => {
    const stored = await db.keys.get('device');
    if (stored) return stored.key;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: KEY_BITS }, false, ['encrypt', 'decrypt']);
    try {
      await db.keys.add({ id: 'device', key });
      return key;
    } catch {
      const winner = await db.keys.get('device');
      if (!winner) throw new Error('vault key unavailable');
      return winner.key;
    }
  };

  // A record that can't be read (other key, damaged data) is treated as missing, never as a crash.
  const open = async (rec: ChatRecord, key: CryptoKey): Promise<StoredChat | null> => {
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv as BufferSource }, key, rec.data);
      const body = JSON.parse(decoder.decode(plain)) as SealedBody;
      return { id: rec.id, title: body.title, createdAt: body.createdAt, updatedAt: rec.updatedAt, messages: body.messages };
    } catch {
      return null;
    }
  };

  const vault: Vault = {
    async listChats() {
      return (await vault.exportAll()).map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
    },
    async getChat(id) {
      const rec = await db.chats.get(id);
      return rec ? open(rec, await deviceKey()) : null;
    },
    async saveChat(chat) {
      const body: SealedBody = { title: chat.title, createdAt: chat.createdAt, messages: chat.messages };
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(), encoder.encode(JSON.stringify(body)));
      await db.chats.put({ id: chat.id, updatedAt: chat.updatedAt, iv, data });
    },
    async deleteChat(id) {
      await db.chats.delete(id);
    },
    async renameChat(id, title) {
      const current = await vault.getChat(id);
      if (current) await vault.saveChat({ ...current, title });
    },
    async exportAll() {
      const records = await db.chats.orderBy('updatedAt').reverse().toArray();
      const key = await deviceKey();
      const chats = await Promise.all(records.map((rec) => open(rec, key)));
      return chats.filter((c): c is StoredChat => c !== null);
    },
    async wipe() {
      await db.transaction('rw', db.chats, db.keys, async () => {
        await db.chats.clear();
        await db.keys.clear();
      });
    },
  };
  return vault;
};
