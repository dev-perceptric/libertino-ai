import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { IcdCode } from '@libertino/contracts';

// The CMS list of billable ICD-10-CM codes, held in memory (about 75,000 short lines). Used to check every code a
// model suggests, and to let clinicians look codes up by code or by words.

export type Icd10 = {
  // The official entry for a code written with or without its dot, or null when it isn't a billable code.
  lookup(code: string): IcdCode | null;
  search(query: string, limit: number): IcdCode[];
};

type Entry = { key: string; code: string; description: string; words: string };

// ICD-10-CM puts the dot after the third character: "J029" is written "J02.9", "I10" stays "I10".
const CATEGORY_LENGTH = 3;
const withDot = (key: string) => (key.length > CATEGORY_LENGTH ? `${key.slice(0, CATEGORY_LENGTH)}.${key.slice(CATEGORY_LENGTH)}` : key);
const keyOf = (code: string) => code.trim().toUpperCase().replace('.', '');

// A query that starts like a code: a letter, then a digit. "j02" and "E11.9" match; "sore throat" does not.
// Try it: https://regex101.com/?regex=%5E%5BA-Za-z%5D%5Cd&testString=j02
const CODE_START = /^[A-Za-z]\d/;

// Splits a line of the CMS file: the code, then one or more spaces, then the description.
// "J029    Acute pharyngitis, unspecified" matches with "J029" and the description; an empty line does not.
// Try it: https://regex101.com/?regex=%5E(%5CS%2B)%5Cs%2B(.%2B)%24&testString=J029%20%20%20%20Acute%20pharyngitis%2C%20unspecified
const LINE = /^(\S+)\s+(.+)$/;

// Runs of spaces or tabs between words: "sore  throat" splits into two words; "throat" has none.
// Try it: https://regex101.com/?regex=%5Cs%2B&testString=sore%20%20throat
const SPACES = /\s+/;

const parseLine = (line: string): Entry | null => {
  const match = LINE.exec(line.trim());
  if (!match) return null;
  const [, key, description] = match;
  return { key, code: withDot(key), description, words: description.toLowerCase() };
};

export const createIcd10 = (lines: readonly string[]): Icd10 => {
  const entries = lines.map(parseLine).filter((entry): entry is Entry => entry !== null);
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const asCode = (entry: Entry): IcdCode => ({ code: entry.code, description: entry.description });

  return {
    lookup(code) {
      const entry = byKey.get(keyOf(code));
      return entry ? asCode(entry) : null;
    },
    search(query, limit) {
      const text = query.trim().toLowerCase();
      if (!text) return [];
      if (CODE_START.test(text)) {
        const prefix = keyOf(text);
        return entries.filter((entry) => entry.key.startsWith(prefix)).slice(0, limit).map(asCode);
      }
      const words = text.split(SPACES);
      // Every word must appear. Shorter descriptions first: "Acute pharyngitis, unspecified" before rarer variants.
      return entries
        .filter((entry) => words.every((word) => entry.words.includes(word)))
        .sort((a, b) => a.description.length - b.description.length)
        .slice(0, limit)
        .map(asCode);
    },
  };
};

export const loadIcd10 = (path: string | URL): Icd10 => createIcd10(gunzipSync(readFileSync(path)).toString('utf8').split('\n'));
