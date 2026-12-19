import type { IcdCode } from '@libertino/contracts';
import type { NoteSection, Visit } from './visitVault';

// Turns a finished note into text that pastes cleanly into an EHR, plus PDF and text files to download.
// Everything here runs in the browser: notes never go to the server to be exported.

export type HeadingStyle = 'caps' | 'colon' | 'plain';
export type Spacing = 'blank' | 'tight';
export type Bullet = '-' | '*';

export type EhrFormat = {
  heading: HeadingStyle;
  spacing: Spacing;
  bullet: Bullet;
  // Swaps curly quotes, long dashes, bullets and other special characters for plain ones some EHRs garble.
  plain: boolean;
  includeCodes: boolean;
};

export type EhrPresetId = 'generic' | 'epic' | 'athena' | 'ecw' | 'oracle' | 'nextgen' | 'practicefusion';

export const EHR_PRESETS: readonly { id: EhrPresetId; name: string; format: EhrFormat }[] = [
  { id: 'generic', name: 'Any EHR', format: { heading: 'caps', spacing: 'blank', bullet: '-', plain: false, includeCodes: false } },
  { id: 'epic', name: 'Epic', format: { heading: 'caps', spacing: 'blank', bullet: '-', plain: true, includeCodes: false } },
  { id: 'athena', name: 'athenahealth', format: { heading: 'colon', spacing: 'blank', bullet: '-', plain: true, includeCodes: false } },
  { id: 'ecw', name: 'eClinicalWorks', format: { heading: 'colon', spacing: 'tight', bullet: '-', plain: true, includeCodes: false } },
  { id: 'oracle', name: 'Oracle Health (Cerner)', format: { heading: 'caps', spacing: 'blank', bullet: '-', plain: true, includeCodes: false } },
  { id: 'nextgen', name: 'NextGen', format: { heading: 'colon', spacing: 'blank', bullet: '*', plain: true, includeCodes: false } },
  { id: 'practicefusion', name: 'Practice Fusion', format: { heading: 'caps', spacing: 'blank', bullet: '-', plain: true, includeCodes: false } },
];

export const isEhrPreset = (value: unknown): value is EhrPresetId => EHR_PRESETS.some((preset) => preset.id === value);

export const presetFormat = (id: EhrPresetId): EhrFormat => (EHR_PRESETS.find((preset) => preset.id === id) ?? EHR_PRESETS[0]).format;

const PLAIN_SWAPS: readonly [string, string][] = [
  ['\u201c', '"'],
  ['\u201d', '"'],
  ['\u2018', "'"],
  ['\u2019', "'"],
  ['\u2013', '-'],
  ['\u2014', '-'],
  ['\u2022', '-'],
  ['\u00b7', '-'],
  ['\u25aa', '-'],
  ['\u2026', '...'],
  ['\u00a0', ' '],
  ['\u2264', '<='],
  ['\u2265', '>='],
  ['\u2192', '->'],
  ['\u00b0', ' deg'],
  ['\u00d7', 'x'],
];

// Plain characters in place of the special ones in PLAIN_SWAPS. Letters with accents stay as they are.
export const plainCharacters = (text: string): string => PLAIN_SWAPS.reduce((out, [from, to]) => out.split(from).join(to), text);

const BULLET_MARKS = ['- ', '* ', '\u2022 '];

// Gives every bulleted line the same mark, keeping its indent.
const markBullets = (text: string, bullet: Bullet) =>
  text
    .split('\n')
    .map((line) => {
      const body = line.trimStart();
      const indent = line.slice(0, line.length - body.length);
      const mark = BULLET_MARKS.find((item) => body.startsWith(item));
      return mark ? `${indent}${bullet} ${body.slice(mark.length)}` : line;
    })
    .join('\n');

const headingOf = (title: string, style: HeadingStyle) => {
  if (style === 'caps') return title.toUpperCase();
  if (style === 'colon') return `${title}:`;
  return title;
};

// One section's words, the way the format asks for them.
export const formatSection = (section: NoteSection, format: EhrFormat): string => {
  const body = markBullets(section.body, format.bullet);
  return format.plain ? plainCharacters(body) : body;
};

export const CODES_TITLE = 'Diagnoses (ICD-10)';

const codesSection = (codes: readonly IcdCode[]): NoteSection => ({
  title: CODES_TITLE,
  body: codes.map((code) => `${code.code} ${code.description}`).join('\n'),
});

// The sections to export: the note, then the codes when the format asks for them and there are some.
export const exportSections = (sections: readonly NoteSection[], codes: readonly IcdCode[], format: Pick<EhrFormat, 'includeCodes'>) =>
  format.includeCodes && codes.length ? [...sections, codesSection(codes)] : [...sections];

// The whole note as one block of text for an EHR's note box.
export const formatNote = (sections: readonly NoteSection[], codes: readonly IcdCode[], format: EhrFormat): string => {
  const gap = format.spacing === 'blank' ? '\n\n' : '\n';
  const text = exportSections(sections, codes, format)
    .map((section) => `${headingOf(section.title, format.heading)}\n${formatSection(section, format)}`)
    .join(gap);
  return format.plain ? plainCharacters(text) : text;
};

const HTML_ESCAPES: readonly [string, string][] = [
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
];

const escapeHtml = (text: string) => HTML_ESCAPES.reduce((out, [from, to]) => out.split(from).join(to), text);

const sectionHtml = (section: NoteSection, format: EhrFormat) => {
  const lines = formatSection(section, format).split('\n');
  const bulleted = lines.filter((line) => line.trim()).every((line) => line.trimStart().startsWith(`${format.bullet} `));
  const title = `<p><b>${escapeHtml(section.title)}</b></p>`;
  if (bulleted && lines.some((line) => line.trim())) {
    const items = lines.filter((line) => line.trim()).map((line) => `<li>${escapeHtml(line.trimStart().slice(format.bullet.length + 1))}</li>`);
    return `${title}<ul>${items.join('')}</ul>`;
  }
  return `${title}<p>${lines.map(escapeHtml).join('<br>')}</p>`;
};

// The note with bold headings and real lists, for EHRs whose note box takes formatted text.
export const noteHtml = (sections: readonly NoteSection[], codes: readonly IcdCode[], format: EhrFormat): string =>
  exportSections(sections, codes, format)
    .map((section) => sectionHtml(section, format))
    .join('');

// Copies the note with both a formatted and a plain version, so any note box gets the best one it can take.
// Browsers without formatted copy get the plain text.
export const copyRich = async (html: string, text: string) => {
  try {
    const item = new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) });
    await navigator.clipboard.write([item]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
};

const MAX_NAME_CHARS = 60;
const SAFE_NAME_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

// A file name from the visit label and date: "room-4-follow-up-2026-12-19.pdf".
export const exportFileName = (title: string, at: number, extension: 'pdf' | 'txt' | 'json') => {
  const words = [...title.toLowerCase()].map((char) => (SAFE_NAME_CHARS.includes(char) ? char : ' ')).join('');
  const slug = words.split(' ').filter(Boolean).join('-').slice(0, MAX_NAME_CHARS) || 'visit';
  const day = new Date(at).toISOString().slice(0, 'yyyy-mm-dd'.length);
  return `${slug}-${day}.${extension}`;
};

export type ExportVisit = Pick<Visit, 'title' | 'createdAt' | 'specialty' | 'sections' | 'codes'> & { noteName: string };

const visitDate = (at: number) => new Date(at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

const visitHeader = (visit: ExportVisit, clinician: string) =>
  [visit.title, `${visitDate(visit.createdAt)}, ${visit.specialty}`, `${visit.noteName}, written for ${clinician}`].join('\n');

export const DRAFT_LINE = 'Draft written with Libertino. Check every section before it goes into the chart.';

const RULE = '-'.repeat(MAX_NAME_CHARS);

// One or more visits as a text file, each with a short header.
export const visitsText = (visits: readonly ExportVisit[], clinician: string, format: EhrFormat): string =>
  `${visits
    .map((visit) => `${visitHeader(visit, clinician)}\n\n${formatNote(visit.sections, visit.codes ?? [], format)}`)
    .join(`\n\n${RULE}\n\n`)}\n\n${DRAFT_LINE}\n`;

export const downloadFile = (name: string, data: BlobPart, type: string) => {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download a moment after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_GRACE_MS);
};

const DOWNLOAD_GRACE_MS = 10_000;
