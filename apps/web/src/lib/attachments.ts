import type { ChatMessage, ImageModelId, ImageSizeId } from '@libertino/contracts';

// What a person can add to a message besides words. Pictures go to the AI as pictures;
// files are read in the browser and sent as text, so nothing is stored on a server.

export type AttachedFile = { name: string; text: string };
export type Attachments = { images: string[]; files: AttachedFile[] };
// A picture Libertino made, kept only in the encrypted chat history on this device.
export type MadePicture = { url: string; prompt: string; model: ImageModelId; size: ImageSizeId };
export type StoredMessage = ChatMessage & { files?: AttachedFile[]; made?: MadePicture };

export const NO_ATTACHMENTS: Attachments = { images: [], files: [] };
export const MAX_FILE_CHARS = 100_000;
export const MAX_FILES_PER_MESSAGE = 5;

export const hasAttachments = (a: Attachments): boolean => a.images.length > 0 || a.files.length > 0;

const longestBacktickRun = (text: string): number =>
  Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));

const MIN_FENCE = 3;

export const fileBlock = (file: AttachedFile): string => {
  const fence = '`'.repeat(Math.max(MIN_FENCE, longestBacktickRun(file.text) + 1));
  return `File: ${file.name}\n${fence}\n${file.text}\n${fence}`;
};

// The words the AI reads: what the person typed, then each file in a fenced block.
export const withFiles = (content: string, files: AttachedFile[] = []): string =>
  [content, ...files.map(fileBlock)].filter((part) => part.length > 0).join('\n\n');

export type AttachmentKind = 'image' | 'pdf' | 'text';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TEXT_EXTENSIONS = [
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'html', 'htm', 'css', 'log', 'ini', 'toml',
  'js', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'cs', 'php', 'sh', 'sql', 'srt', 'vtt',
];

const extensionOf = (name: string): string => name.split('.').pop()?.toLowerCase() ?? '';

export const kindOf = (name: string, type: string): AttachmentKind | null => {
  if (IMAGE_TYPES.includes(type)) return 'image';
  if (type === 'application/pdf' || extensionOf(name) === 'pdf') return 'pdf';
  if (type.startsWith('text/') || TEXT_EXTENSIONS.includes(extensionOf(name))) return 'text';
  return null;
};

export const ACCEPT = [...IMAGE_TYPES, 'application/pdf', 'text/*', ...TEXT_EXTENSIONS.map((e) => `.${e}`)].join(',');

const CUT_NOTE = '\n\n[The rest of this file was cut off.]';

export const clipText = (text: string): string => (text.length > MAX_FILE_CHARS ? text.slice(0, MAX_FILE_CHARS - CUT_NOTE.length) + CUT_NOTE : text);
