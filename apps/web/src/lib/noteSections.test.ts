import { describe, expect, it } from 'vitest';
import { noteAsText, parseNote } from './noteSections';

describe('parseNote', () => {
  it('splits a note at each heading and trims each section', () => {
    expect(parseNote('## Subjective\nSore throat x3d.\n\n## Plan\n- Fluids\n- Rest\n')).toEqual([
      { title: 'Subjective', body: 'Sore throat x3d.' },
      { title: 'Plan', body: '- Fluids\n- Rest' },
    ]);
  });

  it('keeps words that come before the first heading', () => {
    expect(parseNote('Here is the note.\n## Plan\nRest')).toEqual([
      { title: 'Note', body: 'Here is the note.' },
      { title: 'Plan', body: 'Rest' },
    ]);
  });

  it('handles a heading still being written', () => {
    expect(parseNote('## Subj')).toEqual([{ title: 'Subj', body: '' }]);
    expect(parseNote('')).toEqual([]);
  });
});

describe('noteAsText', () => {
  it('writes headings in capitals with a blank line between sections', () => {
    expect(noteAsText([{ title: 'Subjective', body: 'A' }, { title: 'Plan', body: 'B' }])).toBe('SUBJECTIVE\nA\n\nPLAN\nB');
  });
});
