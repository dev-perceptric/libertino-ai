import { z } from 'zod';
import { ChatMessageSchema } from '@libertino/contracts';
import type { ChatSummary, StoredChat } from './vault';

// A chat export is a plain JSON file the person keeps. It is not encrypted:
// the person chose to take their chats off the device.

export const BAD_FILE = "This file isn't a Libertino chat export.";
const APP = 'libertino';
const VERSION = 1;
const INDENT = 2;

const ChatSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  messages: z.array(ChatMessageSchema),
});
const FileSchema = z.object({ app: z.literal(APP), version: z.literal(VERSION), chats: z.array(ChatSchema) });

export const toBackupFile = (chats: StoredChat[]): string =>
  JSON.stringify({ app: APP, version: VERSION, exportedAt: new Date().toISOString(), chats }, null, INDENT);

export const readBackupFile = (text: string): StoredChat[] => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(BAD_FILE);
  }
  const parsed = FileSchema.safeParse(data);
  if (!parsed.success) throw new Error(BAD_FILE);
  return parsed.data.chats;
};

// Keep whichever copy of a chat changed last.
export const planImport = (incoming: StoredChat[], existing: ChatSummary[]): StoredChat[] => {
  const known = new Map(existing.map((c) => [c.id, c.updatedAt]));
  return incoming.filter((c) => (known.get(c.id) ?? -Infinity) < c.updatedAt);
};
