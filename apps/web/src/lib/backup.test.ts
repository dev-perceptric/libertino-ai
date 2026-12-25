import { describe, expect, it } from 'vitest';
import { BAD_FILE, planImport, readBackupFile, toBackupFile } from './backup';
import type { StoredChat } from './vault';

const OLD = 1000;
const NEW = 2000;
const chat = (id: string, updatedAt = OLD): StoredChat => ({
  id,
  title: `Chat ${id}`,
  createdAt: OLD,
  updatedAt,
  messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
});

describe('backup file', () => {
  it('round-trips chats', () => {
    const chats = [chat('a'), chat('b', NEW)];
    expect(readBackupFile(toBackupFile(chats))).toEqual(chats);
  });

  it('keeps pictures and files, including messages with no words', () => {
    const withAttachments: StoredChat = {
      ...chat('c'),
      messages: [
        { role: 'user', content: '', images: ['data:image/jpeg;base64,AAAA'] },
        { role: 'assistant', content: 'a cat' },
        { role: 'user', content: '', files: [{ name: 'notes.txt', text: 'line one' }] },
      ],
    };
    expect(readBackupFile(toBackupFile([withAttachments]))).toEqual([withAttachments]);
  });

  it('keeps pictures Libertino made', () => {
    const made = { url: 'data:image/png;base64,iVBOR', prompt: 'a red fox', model: 'flux-dev', size: 'wide' } as const;
    const withPicture: StoredChat = { ...chat('d'), messages: [{ role: 'user', content: 'a red fox' }, { role: 'assistant', content: '', made }] };
    expect(readBackupFile(toBackupFile([withPicture]))).toEqual([withPicture]);
  });

  it('rejects a file that is not a Libertino export', () => {
    expect(() => readBackupFile('{"hello":"world"}')).toThrow(BAD_FILE);
    expect(() => readBackupFile('not json')).toThrow(BAD_FILE);
  });

  it('rejects a chat with a bad message role', () => {
    const bad = toBackupFile([chat('a')]).replace('"assistant"', '"system"');
    expect(() => readBackupFile(bad)).toThrow(BAD_FILE);
  });
});

describe('planImport', () => {
  it('adds new chats and newer copies, skips older or equal copies', () => {
    const existing = [{ id: 'same', title: 'x', updatedAt: NEW }, { id: 'stale', title: 'y', updatedAt: OLD }];
    const incoming = [chat('same', NEW), chat('stale', NEW), chat('fresh')];
    expect(planImport(incoming, existing).map((c) => c.id)).toEqual(['stale', 'fresh']);
  });
});
