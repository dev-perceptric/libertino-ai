import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { exportFileName, formatNote, noteHtml, plainCharacters, presetFormat, visitsText, type EhrFormat } from './ehrExport';
import { parseEhrSettings } from './ehrSettings';
import { notesPdf, pdfSafe, wrapLine } from './notePdf';
import { makeBackup, readBackup, restoreVisits } from './visitBackup';
import type { Visit, VisitVault } from './visitVault';

const SECTIONS = [
  { title: 'Subjective', body: 'Sore throat \u2014 3 days. \u201cWorse at night.\u201d' },
  { title: 'Plan', body: '\u2022 Fluids\n* Rest\n  - Recheck in 1 week' },
];
const CODES = [{ code: 'J02.9', description: 'Acute pharyngitis, unspecified' }];
const generic = presetFormat('generic');

describe('formatNote', () => {
  it('writes capital headings with a blank line between sections by default', () => {
    expect(formatNote(SECTIONS, CODES, generic)).toBe(
      'SUBJECTIVE\nSore throat \u2014 3 days. \u201cWorse at night.\u201d\n\nPLAN\n- Fluids\n- Rest\n  - Recheck in 1 week',
    );
  });

  it('follows a preset: colon headings, tight spacing, plain characters', () => {
    expect(formatNote(SECTIONS, CODES, presetFormat('ecw'))).toBe(
      'Subjective:\nSore throat - 3 days. "Worse at night."\nPlan:\n- Fluids\n- Rest\n  - Recheck in 1 week',
    );
  });

  it('adds the codes as their own section only when asked', () => {
    const format: EhrFormat = { ...generic, includeCodes: true, bullet: '*' };
    expect(formatNote(SECTIONS, CODES, format)).toContain('\n\nDIAGNOSES (ICD-10)\nJ02.9 Acute pharyngitis, unspecified');
    expect(formatNote(SECTIONS, CODES, format)).toContain('* Fluids\n* Rest');
    expect(formatNote(SECTIONS, [], format)).not.toContain('DIAGNOSES');
  });
});

describe('plain characters', () => {
  it('swaps special characters and keeps accents', () => {
    expect(plainCharacters('Temp 38.5\u00b0 \u2264 2\u00d7 a day\u2026 Jos\u00e9')).toBe('Temp 38.5 deg <= 2x a day... Jos\u00e9');
  });
});

describe('noteHtml', () => {
  it('bolds headings, makes bulleted sections lists and escapes markup', () => {
    const html = noteHtml([{ title: 'A&P', body: '- One <b>\n- Two' }, { title: 'Notes', body: 'Line 1\nLine 2' }], [], generic);
    expect(html).toBe('<p><b>A&amp;P</b></p><ul><li>One &lt;b&gt;</li><li>Two</li></ul><p><b>Notes</b></p><p>Line 1<br>Line 2</p>');
  });
});

describe('files', () => {
  it('names files from the label and date', () => {
    expect(exportFileName('Room 4, follow-up!', Date.UTC(2026, 11, 19), 'pdf')).toBe('room-4-follow-up-2026-12-19.pdf');
    expect(exportFileName('\u5ba4', Date.UTC(2026, 11, 19), 'txt')).toBe('visit-2026-12-19.txt');
  });

  it('puts a header on each visit in a text export and ends with the draft line', () => {
    const visit = { title: 'Room 4', createdAt: Date.UTC(2026, 11, 19, 15), specialty: 'Pediatrics' as const, sections: SECTIONS, codes: CODES, noteName: 'SOAP note' };
    const text = visitsText([visit, { ...visit, title: 'Room 5' }], 'Dana Rivera', generic);
    expect(text.startsWith('Room 4\nDec 19, 2026')).toBe(true);
    expect(text).toContain('SOAP note, written for Dana Rivera');
    expect(text).toContain('\n\n------------------------------------------------------------\n\nRoom 5\n');
    expect(text.trimEnd().endsWith('Check every section before it goes into the chart.')).toBe(true);
  });

  it('makes a PDF with one visit per page start, safe for the standard font', async () => {
    const visit = { title: 'Room 4 \u5ba4', createdAt: 0, specialty: 'Pediatrics' as const, sections: SECTIONS, codes: CODES, noteName: 'SOAP note' };
    const bytes = await notesPdf([visit, visit], 'Dana Rivera', { ...generic, includeCodes: true });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(pdfSafe('Caf\u00e9 \u5ba4 \u2014')).toBe('Caf\u00e9 ? -');
  });

  it('wraps long lines and breaks words wider than the page', () => {
    const fits = (line: string) => line.length <= 5;
    expect(wrapLine('aa bb cc', fits)).toEqual(['aa bb', 'cc']);
    expect(wrapLine('abcdefghij', fits)).toEqual(['abcde', 'fghij']);
    expect(wrapLine('', fits)).toEqual(['']);
  });
});

describe('EHR settings', () => {
  it('falls back to the preset for damaged fields and to Any EHR for junk', () => {
    expect(parseEhrSettings(JSON.stringify({ preset: 'athena', format: { heading: 'bold', plain: false } }))).toEqual({
      preset: 'athena',
      format: { ...presetFormat('athena'), plain: false },
    });
    expect(parseEhrSettings('not json').preset).toBe('generic');
    expect(parseEhrSettings(null).preset).toBe('generic');
  });
});

const visit = (id: string, updatedAt: number): Visit => ({
  id,
  title: `Visit ${id}`,
  createdAt: 1,
  updatedAt,
  durationMs: 0,
  specialty: 'Pediatrics',
  noteStyle: 'soap',
  transcript: 'words',
  clinicianNotes: '',
  sections: SECTIONS,
  codes: CODES,
});

const memoryVault = (start: Visit[]): VisitVault & { saved: Visit[] } => {
  const store = new Map(start.map((item) => [item.id, item]));
  const saved: Visit[] = [];
  return {
    saved,
    list: async () => [...store.values()].map((item) => ({ ...item, hasNote: true, codeCount: 0, letterCount: 0 })),
    get: async (id) => store.get(id) ?? null,
    save: async (item) => {
      saved.push(item);
      store.set(item.id, item);
    },
    remove: async (id) => {
      store.delete(id);
    },
  };
};

describe('visit backups', () => {
  it('round-trips visits and skips ones that look wrong', () => {
    const text = makeBackup([visit('a', 1)], new Date(0));
    const withJunk = JSON.stringify({ ...JSON.parse(text), visits: [...JSON.parse(text).visits, { id: 'b' }] });
    expect(readBackup(withJunk)).toEqual({ visits: [visit('a', 1)], skipped: 1 });
    expect(readBackup('{"app":"other"}')).toEqual({ error: 'not_backup' });
    expect(readBackup('nope')).toEqual({ error: 'not_backup' });
  });

  it('restores new visits and newer copies only', async () => {
    const vault = memoryVault([visit('a', 5), visit('b', 5)]);
    const restored = await restoreVisits(vault, [visit('a', 3), visit('b', 9), visit('c', 1)]);
    expect(restored).toBe(2);
    expect(vault.saved.map((item) => item.id).sort()).toEqual(['b', 'c']);
  });
});
