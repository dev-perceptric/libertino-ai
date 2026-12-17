import { z } from 'zod';
import { IMAGE_MODEL_IDS, IMAGE_SIZE_IDS, MAX_IMAGE_PROMPT_CHARS, MAX_MESSAGE_CHARS } from '@libertino/contracts';
import { MAX_FILE_CHARS } from './attachments';
import type { ChatSummary, StoredChat } from './vault';

// A chat export is a plain JSON file the person keeps. It is not encrypted:
// the person chose to take their chats off the device.

export const BAD_FILE = "This file isn't a Libertino chat export.";
const APP = 'libertino';
const VERSION = 1;
const INDENT = 2;

// Saved messages may hold only a picture or only a file, so this is looser than what
// the gateway accepts for a single send.
const StoredMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(MAX_MESSAGE_CHARS),
  images: z.array(z.string().startsWith('data:image/')).optional(),
  files: z.array(z.object({ name: z.string(), text: z.string().max(MAX_FILE_CHARS) })).optional(),
  made: z
    .object({
      url: z.string().startsWith('data:image/'),
      prompt: z.string().max(MAX_IMAGE_PROMPT_CHARS),
      model: z.enum(IMAGE_MODEL_IDS),
      size: z.enum(IMAGE_SIZE_IDS),
    })
    .optional(),
});

const ChatSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  messages: z.array(StoredMessageSchema),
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
