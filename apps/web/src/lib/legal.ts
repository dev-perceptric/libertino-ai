import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type LegalDoc = 'privacy' | 'terms' | 'rules' | 'support';

export const readLegal = async (doc: LegalDoc): Promise<string> => {
  'use cache';
  return readFile(path.join(process.cwd(), 'content', 'legal', `${doc}.md`), 'utf8');
};
