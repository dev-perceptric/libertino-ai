/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { DocumentError } from "./errors";

// Emoji, with the marks that join them, color them or make flags and keys of them
const EMOJI =
  /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\p{Join_Control}|\p{Variation_Selector}|\u20E3|[\u{E0020}-\u{E007F}]/u;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Variation_Selector}]/u;
// A person reads them, so a few are enough
const MOST_NAMED = 20;

// New lines of other programs. Two of them are invisible, and no font has them.
const OTHER_LINE_ENDS = /\r\n?|[\v\f\u0085\u2028\u2029]/g;

// "fi" as one character, as text copied from a PDF has it
const LIGATURE = /[\uFB00-\uFB06]/;

const ALIKE: Record<string, string> = { "\u2010": "-", "\u2011": "-", "\u202F": "\u00A0" };

/** What the fonts can show for one character: itself, something alike or nothing. Undefined when they can't. */
const showable = (letter: string, letters: ReadonlySet<number>): string | undefined => {
  if (letter === "\n") return letter;
  if (letter === "\t") return " ";
  if (INVISIBLE.test(letter)) return "";
  if (ALIKE[letter]) return ALIKE[letter];
  if (LIGATURE.test(letter)) return letter.normalize("NFKC");
  if (letters.has(letter.codePointAt(0)!)) return letter;
  if (/\p{Zs}/u.test(letter)) return " ";
  if (EMOJI.test(letter)) return "";
  const plain = letter.normalize("NFKC");
  return [...plain].every((part) => letters.has(part.codePointAt(0)!)) ? plain : undefined;
};

/**
 * The same value with texts our fonts can show: no emoji and nothing invisible. A PDF leaves out or garbles
 * what its font lacks without an error, so letters we can't show stop the document.
 */
export const prepare = <T>(value: T, letters: ReadonlySet<number>): T => {
  const missing = new Set<string>();

  const text = (original: string): string => {
    let result = "";
    let dropped = false;
    for (const letter of original.replace(OTHER_LINE_ENDS, "\n").normalize("NFC")) {
      const shown = showable(letter, letters);
      if (shown === undefined) missing.add(letter);
      else if (shown === "") dropped ||= EMOJI.test(letter);
      else {
        // "Party 🎉 for" leaves one space
        const isDoubleSpace = dropped && shown === " " && (result === "" || result.endsWith(" "));
        if (!isDoubleSpace) result += shown;
        dropped = false;
      }
    }
    return result;
  };

  const walk = (part: unknown): unknown => {
    if (typeof part === "string") return text(part);
    if (Array.isArray(part)) return part.map(walk);
    if (part && typeof part === "object")
      return Object.fromEntries(Object.entries(part).map(([key, item]) => [key, walk(item)]));
    return part;
  };

  const result = walk(value) as T;
  if (missing.size) throw new DocumentError("unsupported_characters", [...missing].slice(0, MOST_NAMED).join(""));
  return result;
};
