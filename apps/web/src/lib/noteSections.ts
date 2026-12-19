import type { NoteSection } from './visitVault';

const HEADING_MARK = '## ';

// Splits the model's note into its sections at each "## " heading. Words before the first heading are kept
// under "Note" so nothing is lost.
export const parseNote = (text: string): NoteSection[] =>
  text.split('\n').reduce<NoteSection[]>((sections, line) => {
    if (line.startsWith(HEADING_MARK)) return [...sections, { title: line.slice(HEADING_MARK.length).trim(), body: '' }];
    if (!sections.length) {
      return line.trim() ? [{ title: 'Note', body: line }] : sections;
    }
    const last = sections[sections.length - 1];
    const body = last.body ? `${last.body}\n${line}` : line;
    return [...sections.slice(0, -1), { ...last, body }];
  }, []).map((section) => ({ ...section, body: section.body.trim() }));

// The note as plain text for pasting into an EHR: each heading in capitals, then its text.
export const noteAsText = (sections: NoteSection[]): string =>
  sections.map((section) => `${section.title.toUpperCase()}\n${section.body}`).join('\n\n');

export const sectionAsText = (section: NoteSection): string => section.body;
