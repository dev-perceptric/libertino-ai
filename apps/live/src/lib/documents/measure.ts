/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { breakWord, WIDE } from "./line-breaks";

// Shares of the font size, a little above the average of our fonts, which vary from "i" to "W"
const WIDE_LETTER = 1;
const CAPITAL = 0.75;
const LETTER = 0.58;
const SPACE = 0.28;

const letterWidth = (letter: string): number => {
  if (letter === " " || letter === "\u00A0") return SPACE;
  if (WIDE.test(letter)) return WIDE_LETTER;
  return /\p{Lu}/u.test(letter) ? CAPITAL : LETTER;
};

const widthOf = (text: string): number => [...text].reduce((sum, letter) => sum + letterWidth(letter), 0);

/** Cuts words that are wider than a line, which would run into the next column. `mark` goes where one is cut. */
export const cutWords = (text: string, width: number, mark = ""): string =>
  text
    .split("\n")
    .map((paragraph) =>
      paragraph
        .split(" ")
        .map((word) => cutWord(word, width, mark))
        .join(" ")
    )
    .join("\n");

const cutWord = (word: string, width: number, mark: string): string => {
  // Wide letters can end a line anywhere
  if (widthOf(word) <= width || WIDE.test(word)) return word;
  const pieces = [""];
  for (const letter of word) {
    const piece = pieces[pieces.length - 1];
    if (piece && widthOf(piece + letter + mark) > width) pieces.push(letter);
    else pieces[pieces.length - 1] = piece + letter;
  }
  return pieces.join(`${mark}\n`);
};

const linesOf = (paragraph: string, width: number): number => {
  let lines = 1;
  let used = 0;
  for (const word of paragraph.split(" ")) {
    // The same pieces the PDF may end a line after
    for (const piece of breakWord(word)) {
      const needed = widthOf(piece);
      if (used > 0 && used + needed > width) {
        lines += 1;
        used = 0;
      }
      used += needed;
    }
    used += SPACE;
  }
  return lines;
};

/** About how many lines a text takes. `width` is the room of one line, in font sizes. */
export const lineCount = (text: string, width: number): number =>
  text.split("\n").reduce((sum, paragraph) => sum + linesOf(paragraph, width), 0);
