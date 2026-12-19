import type { PDFFont, PDFPage } from 'pdf-lib';
import { DRAFT_LINE, exportSections, formatSection, plainCharacters, type EhrFormat, type ExportVisit } from './ehrExport';

// Builds a PDF of one or more notes in the browser: a short header per visit, each section under its heading,
// and the draft line on every page. Each visit starts on a new page.

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 54;
const SIDES = 2;
const TEXT_WIDTH = PAGE_WIDTH - MARGIN * SIDES;
const TITLE_SIZE = 16;
const META_SIZE = 9.5;
const HEADING_SIZE = 9.5;
const BODY_SIZE = 10.5;
const LINE_GAP = 1.45;
const SECTION_GAP = 10;
const HEADING_GAP = SECTION_GAP / SIDES;
const FOOTER_SIZE = 8;
const FOOTER_Y = 30;
const FOOTER_ROOM = 12;
const BOTTOM = MARGIN + FOOTER_ROOM;
const LAST_LATIN_1 = 0xff;
const FIRST_PRINTABLE = 0x20;
const INK = 0.09;
const MUTED = 0.42;

// The standard PDF fonts only hold Latin-1, so anything else becomes "?" in place of breaking the file.
export const pdfSafe = (text: string) =>
  [...plainCharacters(text)]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      if (char === '\n') return char;
      return code >= FIRST_PRINTABLE && code <= LAST_LATIN_1 ? char : '?';
    })
    .join('');

// Splits one paragraph into lines that fit the width, breaking long words when they must.
export const wrapLine = (text: string, fits: (line: string) => boolean): string[] => {
  const words = text.split(' ');
  const lines = words.reduce<string[]>((done, word) => {
    const current = done.at(-1) ?? '';
    const joined = current ? `${current} ${word}` : word;
    if (fits(joined)) return [...done.slice(0, -1), joined];
    if (fits(word)) return [...done, word];
    // A word wider than the page: cut it into pieces that fit.
    const pieces = [...word].reduce<string[]>((parts, char) => {
      const last = parts.at(-1) ?? '';
      return fits(last + char) ? [...parts.slice(0, -1), last + char] : [...parts, char];
    }, ['']);
    const kept = current ? done : done.slice(0, -1);
    return [...kept, ...pieces.filter(Boolean)];
  }, ['']);
  return lines.length ? lines : [''];
};

type Fonts = { regular: PDFFont; bold: PDFFont };

const gray = async (level: number) => (await import('pdf-lib')).rgb(level, level, level);

export const notesPdf = async (visits: readonly ExportVisit[], clinician: string, format: EhrFormat): Promise<Uint8Array> => {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(visits.length === 1 ? pdfSafe(visits[0].title) : 'Visit notes');
  doc.setProducer('Libertino');
  const fonts: Fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const ink = await gray(INK);
  const muted = await gray(MUTED);

  let page: PDFPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  const newPage = () => {
    page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = PAGE_HEIGHT - MARGIN;
  };

  const write = (text: string, size: number, font: PDFFont, color = ink) => {
    const height = size * LINE_GAP;
    pdfSafe(text)
      .split('\n')
      .flatMap((paragraph) => wrapLine(paragraph, (line) => font.widthOfTextAtSize(line, size) <= TEXT_WIDTH))
      .forEach((line) => {
        if (y - height < BOTTOM) newPage();
        y -= height;
        page.drawText(line, { x: MARGIN, y, size, font, color });
      });
  };

  visits.forEach((visit, index) => {
    if (index > 0) newPage();
    write(visit.title, TITLE_SIZE, fonts.bold);
    const when = new Date(visit.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    write(`${when}   ${visit.specialty}   ${visit.noteName}   Written for ${clinician}`, META_SIZE, fonts.regular, muted);
    y -= SECTION_GAP;
    exportSections(visit.sections, visit.codes ?? [], format).forEach((section) => {
      y -= HEADING_GAP;
      write(section.title.toUpperCase(), HEADING_SIZE, fonts.bold, muted);
      write(formatSection(section, format) || ' ', BODY_SIZE, fonts.regular);
    });
  });

  const pages = doc.getPages();
  pages.forEach((each, at) => {
    each.drawText(DRAFT_LINE, { x: MARGIN, y: FOOTER_Y, size: FOOTER_SIZE, font: fonts.regular, color: muted });
    const label = `${at + 1} of ${pages.length}`;
    each.drawText(label, { x: PAGE_WIDTH - MARGIN - fonts.regular.widthOfTextAtSize(label, FOOTER_SIZE), y: FOOTER_Y, size: FOOTER_SIZE, font: fonts.regular, color: muted });
  });
  return doc.save();
};
