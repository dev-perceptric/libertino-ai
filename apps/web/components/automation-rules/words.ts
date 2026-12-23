/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TRuleWord } from "@plane/types";

// A word that fills itself in, with days for a date. Matches "{name}" → "name" and "{today+5w}" → "today"; rejects "{Name}" and "{ name }".
// https://regex101.com/?flavor=javascript&regex=%5C%7B%28%5Ba-z_%5D%2B%29%28%3F%3A%5B%2B-%5D%5Cd%7B1%2C3%7Dw%3F%29%3F%5C%7D&flags=g&testString=%7Bname%7D%0A%7Btoday%2B5w%7D%0A%7BName%7D%0A%7B%20name%20%7D
const WORD_PATTERN = /\{([a-z_]+)(?:[+-]\d{1,3}w?)?\}/g;

/** An example of a date that moves along, offered as a word of its own. */
const LATER = "today+5w";
export const TODAY_LATER = { key: LATER, label: "today_later" };

/** A word the way someone types it. */
export const asWord = (key: string) => `{${key}}`;

/** Words that only some steps have. Everywhere else they stay empty. */
const STEP_WORDS = new Set(["contact", "list", "count", "new_item", "new_item_link"]);

/** The words someone used that won't be filled in: unknown ones, ones of another step, and ones a client can't read. */
export const checkWords = (text: string, words: TRuleWord[], isForClient: boolean) => {
  const used = [...new Set([...text.matchAll(WORD_PATTERN)].map((match) => match[1] ?? ""))];
  const find = (key: string) => words.find((word) => word.key === key);
  return {
    unknown: used.filter((key) => !find(key) && !STEP_WORDS.has(key)).map(asWord),
    elsewhere: used.filter((key) => !find(key) && STEP_WORDS.has(key)).map(asWord),
    hidden: isForClient ? used.filter((key) => find(key)?.for_client === false).map(asWord) : [],
  };
};

export type TTypedWord = {
  /** Where the brace is */
  start: number;
  /** What was typed after it */
  query: string;
};

/** The word someone is typing at the caret, once there's an open brace before it. */
export const getTypedWord = (text: string, caret: number): TTypedWord | undefined => {
  const start = text.lastIndexOf("{", caret - 1);
  if (start < 0) return undefined;
  const query = text.slice(start + 1, caret);
  const isDone = [" ", "\n", "}"].some((end) => query.includes(end));
  return isDone ? undefined : { start, query: query.toLowerCase() };
};
