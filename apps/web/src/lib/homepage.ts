import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CONTENT } from './sitePage';

let built: string | null = null;
/** The homepage as homepage/build.mjs wrote it. Its links to guides are finished in menus.ts. */
export const homepage = (): string => (built ??= readFileSync(path.join(CONTENT, 'home.html'), 'utf8'));
