/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

type TSeparators = { decimal: string; group: string };

/** How people write numbers in this language, such as "1.200,50" or "1,200.50". */
export const getSeparators = (locale: string): TSeparators => {
  const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(12345.6);
  const find = (type: string, fallback: string) => parts.find((part) => part.type === type)?.value ?? fallback;
  return { decimal: find("decimal", "."), group: find("group", ",") };
};

/**
 * The number someone typed or pasted, as text for the server: "$1,200.00", "95,50" and "1 200" all work.
 * `undefined` when it isn't a number.
 */
export const readNumber = (typed: string, { group }: TSeparators): string | undefined => {
  // Currency signs and codes, percent signs and every kind of space
  const text = typed.replace(/[\p{Sc}\s%'’]|[A-Z]{3}/gu, "");
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(text)) return undefined;
  const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  if (last < 0) return text;
  const mark = text[last];
  const other = mark === "." ? "," : ".";
  const isRepeated = text.indexOf(mark) !== last;
  // "1,200" is a thousand in English and one point two in German
  const isGroup = isRepeated || (mark === group && text.length - last === 4 && !text.includes(other));
  const whole = text.slice(0, last).replace(/[.,]/g, "");
  const rest = text.slice(last + 1);
  if (isGroup) return /^\d{1,3}(\D\d{3})+$/.test(text) ? `${whole}${rest}` : undefined;
  if (rest.length > 2) return Number(`${whole || "0"}.${rest}`).toFixed(2);
  return rest ? `${whole || "0"}.${rest}` : whole;
};

export type TPastedLine = { name: string; quantity?: string; price?: string };

/**
 * Rows from a spreadsheet: a name, then a quantity and a price. One number is a price. Titles above the columns are
 * left out.
 */
export const readPastedLines = (text: string, separators: TSeparators): TPastedLine[] => {
  const rows = text
    .split(/\r?\n/)
    .map((row) => row.split("\t").map((cell) => cell.trim()))
    .filter((cells) => cells.some(Boolean));
  const lines = rows.flatMap((cells) => {
    const position = cells.findIndex((cell) => cell && readNumber(cell, separators) === undefined);
    if (position < 0) return [];
    const numbers = cells
      .slice(position + 1)
      .map((cell) => readNumber(cell, separators))
      .filter((number) => number !== undefined);
    return [
      { name: cells[position].slice(0, 200), numbers, isOnlyText: !numbers.length && cells.filter(Boolean).length > 1 },
    ];
  });
  const hasTitles = lines[0]?.isOnlyText && lines.some(({ numbers }) => numbers.length > 0);
  return lines.slice(hasTitles ? 1 : 0).map(({ name, numbers }) => {
    if (numbers.length > 1) return { name, quantity: numbers[0], price: numbers[1] };
    return numbers.length ? { name, price: numbers[0] } : { name };
  });
};
