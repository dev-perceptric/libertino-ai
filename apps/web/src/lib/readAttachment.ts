import { MAX_IMAGE_CHARS } from '@libertino/contracts';
import { type AttachedFile, clipText, kindOf } from './attachments';

// Browser-only: turns a picked file into a small picture or plain text. Nothing leaves
// the device here; the result goes into the message the person sends.

export type Picked = { kind: 'image'; url: string } | { kind: 'file'; file: AttachedFile };

export const UNSUPPORTED = 'Libertino can read pictures (PNG, JPG, WebP, GIF), PDFs and text files.';
export const UNREADABLE = "Couldn't read that file.";
export const NO_TEXT_IN_PDF = 'That PDF has no text to read. It may be a scan.';
export const IMAGE_TOO_BIG = 'That picture is too big.';
const OWN_MESSAGES = [NO_TEXT_IN_PDF, IMAGE_TOO_BIG];

const MAX_SIDE = 1600;
const QUALITIES = [0.85, 0.7, 0.5];

const shrinkImage = async (file: File): Promise<string> => {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(UNREADABLE);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of QUALITIES) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length <= MAX_IMAGE_CHARS) return url;
  }
  throw new Error(IMAGE_TOO_BIG);
};

const readPdf = async (file: File): Promise<string> => {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  await task.destroy();
  const text = pages.join('\n\n').trim();
  if (!text) throw new Error(NO_TEXT_IN_PDF);
  return text;
};

export const readAttachment = async (file: File): Promise<Picked> => {
  const kind = kindOf(file.name, file.type);
  if (!kind) throw new Error(UNSUPPORTED);
  try {
    if (kind === 'image') return { kind: 'image', url: await shrinkImage(file) };
    const text = kind === 'pdf' ? await readPdf(file) : await file.text();
    return { kind: 'file', file: { name: file.name, text: clipText(text) } };
  } catch (error) {
    throw error instanceof Error && OWN_MESSAGES.includes(error.message) ? error : new Error(UNREADABLE);
  }
};
