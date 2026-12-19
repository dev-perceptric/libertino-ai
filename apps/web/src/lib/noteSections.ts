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

// The note with "## " headings, the way the scribe writes it, for sending back to be edited.
export const noteAsMarkdown = (sections: NoteSection[]): string =>
  sections.map((section) => `${HEADING_MARK}${section.title}\n${section.body}`).join('\n\n');

// True when the clinician changed any section of the note the scribe first wrote.
export const noteChanged = (before: readonly NoteSection[] | undefined, after: readonly NoteSection[]): boolean =>
  Boolean(before?.length) &&
  (before?.length !== after.length || after.some((section, index) => section.title !== before[index]?.title || section.body.trim() !== before[index]?.body.trim()));
