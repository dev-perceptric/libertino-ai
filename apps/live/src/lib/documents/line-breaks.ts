/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Chinese, Japanese and Korean, with their full-width marks
export const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\u30FC\uFF00-\uFFEF]/u;
const NO_LINE_START = new Set(
  "、。，．・：；？！」』）】〕〉》］｝ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々…‥％’”)]}.,:;!?%"
);
const NO_LINE_END = new Set("「『（【〔〈《［｛‘“￥＄([{");
const LONGEST_WORD = 28;
const PIECE = 14;

/** Words, and single wide characters. */
const split = (word: string): string[] => {
  const pieces: string[] = [];
  let narrow: string[] = [];
  const endWord = () => {
    if (narrow.length <= LONGEST_WORD) {
      if (narrow.length) pieces.push(narrow.join(""));
    } else {
      for (let at = 0; at < narrow.length; at += PIECE) pieces.push(narrow.slice(at, at + PIECE).join(""));
    }
    narrow = [];
  };
  for (const letter of word) {
    if (WIDE.test(letter)) {
      endWord();
      pieces.push(letter);
    } else {
      narrow.push(letter);
    }
  }
  endWord();
  return pieces;
};

/**
 * Where a line may end, for react-pdf. Its own rules are English ones for every language.
 * The empty text before each piece allows a line to end there without a hyphen.
 */
export const breakWord = (word: string | null): string[] => {
  if (!word) return [];
  if (/^ +$/.test(word)) return word.split("");
  const lines: string[] = [];
  let glue = false;
  for (const piece of split(word)) {
    const last = lines.length - 1;
    if (last >= 0 && (glue || NO_LINE_START.has(piece))) lines[last] += piece;
    else lines.push(piece);
    glue = NO_LINE_END.has(piece);
  }
  return lines.flatMap((piece) => ["", piece]);
};
