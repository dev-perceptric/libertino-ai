import { expect, it } from 'vitest';
import { loadIcd10 } from './icd10.js';

const SEARCH_LIMIT = 20;
const icd10 = loadIcd10(new URL('../data/icd10cm-codes-2026.txt.gz', import.meta.url));

it('the shipped CMS list looks up billable codes with or without the dot', () => {
  expect(icd10.lookup('E11.9')).toEqual({ code: 'E11.9', description: 'Type 2 diabetes mellitus without complications' });
  expect(icd10.lookup('e119')?.code).toBe('E11.9');
  expect(icd10.lookup('I10')?.description).toBe('Essential (primary) hypertension');
  expect(icd10.lookup('S52.521A')?.code).toBe('S52.521A');
  // A category with codes under it is not billable on its own.
  expect(icd10.lookup('J02')).toBeNull();
  expect(icd10.lookup('Z99.999')).toBeNull();
});

it('the shipped list is complete and searchable by words', () => {
  // The first and last codes of the file, and one from each end of the alphabet in between.
  expect(['A00.0', 'B95.0', 'M54.50', 'R05.9', 'Z99.89', 'U07.1'].map((code) => icd10.lookup(code)?.code)).toEqual([
    'A00.0',
    'B95.0',
    'M54.50',
    'R05.9',
    'Z99.89',
    'U07.1',
  ]);
  const diabetes = icd10.search('type 2 diabetes', SEARCH_LIMIT).map((code) => code.code);
  expect(diabetes).toContain('E11.9');
  expect(diabetes.length).toBe(SEARCH_LIMIT);
});
