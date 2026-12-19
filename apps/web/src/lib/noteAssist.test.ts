import { describe, expect, it } from 'vitest';
import { MAX_PREFERENCES, emDescription } from '@libertino/contracts';
import { noteAsMarkdown, noteChanged, parseNote } from './noteSections';
import { parsePreferences, withPreferences } from './notePreferences';
import { earlierVisits, knownPatients, patientKey } from './patientHistory';
import { makeBackup, readBackup } from './visitBackup';
import type { Visit, VisitSummary } from './visitVault';

const summary = (id: string, patient: string | undefined, createdAt: number, hasNote = true): VisitSummary => ({
  id,
  title: id,
  createdAt,
  durationMs: 0,
  noteStyle: 'soap',
  patient,
  hasNote,
  codeCount: 0,
  letterCount: 0,
});

describe('note preferences', () => {
  it('keeps short lines and skips repeats', () => {
    expect(parsePreferences('["Use bullets.", 3, "", "Line\\nbreak"]')).toEqual(['Use bullets.', 'Line break']);
    expect(parsePreferences('not json')).toEqual([]);
    expect(parsePreferences('{"a":1}')).toEqual([]);
    expect(withPreferences(['Use bullets.'], ['use bullets', 'Spell out abbreviations', ' '])).toEqual(['Use bullets.', 'Spell out abbreviations']);
    const many = Array.from({ length: MAX_PREFERENCES + 5 }, (_, index) => `Rule ${index}`);
    expect(withPreferences([], many)).toHaveLength(MAX_PREFERENCES);
  });
});

describe('patients', () => {
  it('matches a patient however the label is spaced or cased', () => {
    expect(patientKey('  JD   1042 ')).toBe('jd 1042');
    const list = [summary('c', 'jd 1042', 3), summary('b', 'JD 1042', 2), summary('a', 'MK', 1), summary('d', undefined, 4), summary('e', 'JD 1042', 5, false)];
    expect(knownPatients(list)).toEqual(['jd 1042', 'MK']);
    expect(earlierVisits(list, 'jd  1042').map((item) => item.id)).toEqual(['c', 'b']);
    expect(earlierVisits(list, 'jd 1042', 'c').map((item) => item.id)).toEqual(['b']);
    expect(earlierVisits(list, '')).toEqual([]);
  });
});

describe('note edits', () => {
  const note = [
    { title: 'Assessment', body: 'Viral pharyngitis.' },
    { title: 'Plan', body: 'Rest.' },
  ];

  it('round-trips through the headings the scribe writes', () => {
    expect(parseNote(noteAsMarkdown(note))).toEqual(note);
  });

  it('tells when the clinician changed the note', () => {
    expect(noteChanged(undefined, note)).toBe(false);
    expect(noteChanged(note, note.map((section) => ({ ...section, body: `${section.body} ` })))).toBe(false);
    expect(noteChanged(note, [note[0], { title: 'Plan', body: '1. Rest.' }])).toBe(true);
    expect(noteChanged(note, [note[0]])).toBe(true);
  });
});

describe('visit levels and backups', () => {
  it('describes each level in plain words', () => {
    expect(emDescription('99213')).toBe('Established patient, low complexity');
    expect(emDescription('99205')).toBe('New patient, high complexity');
    expect(emDescription('99211')).toBe('Established patient, minimal visit');
  });

  it('keeps the patient, pre-visit summary, first draft and level in a backup', () => {
    const visit: Visit = {
      id: 'v1',
      title: 'Visit',
      createdAt: 1,
      updatedAt: 2,
      durationMs: 0,
      specialty: 'Pediatrics',
      noteStyle: 'soap',
      transcript: 't',
      clinicianNotes: '',
      sections: [{ title: 'Plan', body: '1. Rest.' }],
      patient: 'JD',
      previsit: 'Last visit\n- asthma',
      firstDraft: [{ title: 'Plan', body: 'Rest.' }],
      em: { code: '99213', description: 'Established patient, low complexity' },
      emPatient: 'established',
    };
    const read = readBackup(makeBackup([visit]));
    expect(read).toEqual({ visits: [visit], skipped: 0 });
  });
});
