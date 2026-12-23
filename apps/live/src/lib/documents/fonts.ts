/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Font } from "@react-pdf/renderer";
import { breakWord } from "./line-breaks";

export type TDocumentFont = "inter" | "source_serif";

const REGULAR = "400Regular";
const BOLD = "700Bold";
const ITALIC = "_Italic";

// Whole fonts: the small ones per script make react-pdf end a line in the middle of "Łódź", where the file changes.
// Uncompressed: a large .woff takes 16 seconds per document.
const FAMILIES: Record<string, { file: string; bold?: boolean; italic?: boolean }> = {
  "Document Inter": { file: "Inter", bold: true, italic: true },
  "Document Serif": { file: "SourceSerif4", bold: true, italic: true },
  "Document Georgian": { file: "NotoSansGeorgian", bold: true },
  "Document JP": { file: "NotoSansJP" },
  "Document SC": { file: "NotoSansSC" },
  "Document TC": { file: "NotoSansTC" },
  "Document KR": { file: "NotoSansKR" },
};

const EAST_ASIAN = ["Document JP", "Document SC", "Document TC", "Document KR"];

// The same character is drawn a little differently in each of these languages
const EAST_ASIAN_BY_LANGUAGE: Record<string, string> = {
  ja: "Document JP",
  "zh-CN": "Document SC",
  "zh-TW": "Document TC",
  ko: "Document KR",
};

/** The fonts of a document, each one for what the ones before it lack. */
export const fontStack = (font: TDocumentFont, language: string): string[] => [
  ...new Set([
    font === "source_serif" ? "Document Serif" : "Document Inter",
    "Document Inter",
    "Document Georgian",
    EAST_ASIAN_BY_LANGUAGE[language] ?? EAST_ASIAN[0],
    ...EAST_ASIAN,
  ]),
];

/** `assets/fonts`, from the source, the build and the image alike. */
const fontFolder = (): string => {
  let folder = path.dirname(fileURLToPath(import.meta.url));
  while (!existsSync(path.join(folder, "assets/fonts"))) {
    const parent = path.dirname(folder);
    if (parent === folder) throw new Error("The document fonts are missing");
    folder = parent;
  }
  return path.join(folder, "assets/fonts");
};

const STYLES = [
  { fontWeight: 400, fontStyle: "normal" },
  { fontWeight: 400, fontStyle: "italic" },
  { fontWeight: 700, fontStyle: "normal" },
  { fontWeight: 700, fontStyle: "italic" },
] as const;

const load = async (): Promise<ReadonlySet<number>> => {
  const folder = fontFolder();
  for (const [family, { file, bold, italic }] of Object.entries(FAMILIES)) {
    // A font without bold or italic shows its own letters in its place
    const fonts = STYLES.map(({ fontWeight, fontStyle }) => {
      const weight = bold && fontWeight === 700 ? BOLD : REGULAR;
      const slant = italic && fontStyle === "italic" ? ITALIC : "";
      return { src: path.join(folder, `${file}_${weight}${slant}.ttf`), fontWeight, fontStyle };
    });
    Font.register({ family, fonts });
  }
  Font.registerHyphenationCallback(breakWord);

  const letters = new Set<number>();
  await Promise.all(
    Object.keys(FAMILIES).map(async (fontFamily) => {
      const descriptor = { fontFamily, fontWeight: 400, fontStyle: "normal" as const };
      await Font.load(descriptor);
      const { characterSet = [] } = (Font.getFont(descriptor)?.data ?? {}) as { characterSet?: number[] };
      if (!characterSet.length) throw new Error(`No letters in ${fontFamily}`);
      for (const letter of characterSet) letters.add(letter);
    })
  );
  return letters;
};

let loading: Promise<ReadonlySet<number>> | undefined;

/** Registers the fonts once. Resolves to every character they can show. */
export const loadFonts = (): Promise<ReadonlySet<number>> => (loading ??= load());

/**
 * Call before each document. Fonts remember the characters behind their shapes, and saving a document leaves
 * some without one: the next text with a curly apostrophe would look right, but copy and search as "n0a".
 */
export const forgetShapes = (): void => {
  for (const fontFamily of Object.keys(FAMILIES))
    for (const style of STYLES) {
      const font = Font.getFont({ fontFamily, ...style })?.data as unknown as { _glyphs?: object } | null;
      if (font?._glyphs) font._glyphs = {};
    }
};
