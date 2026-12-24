/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TBankLine } from "@plane/types";
// components
import { readNumber } from "@/components/budgets/numbers";

type TSeparators = Parameters<typeof readNumber>[1];

/** Which column is what, counted from 0. */
export type TStatementColumns = {
  date: number | undefined;
  amount: number | undefined;
  /** Money that went out, when it has its own column */
  out: number | undefined;
  /** Says "in" or "out" next to an amount without a sign */
  direction: number | undefined;
  /** The code of the currency, when each row has one */
  currency: number | undefined;
  /** Everything that can tell who it's from and what for */
  texts: number[];
};

export type TStatement = {
  /** The names above the columns, or nothing when it starts right away */
  titles: string[] | undefined;
  rows: string[][];
  columns: TStatementColumns;
  /** All of it was clear, so nobody has to look at the columns */
  isClear: boolean;
  /** The only currency in the file, if it says so */
  currency: string | undefined;
};

/** Whether the day or the month comes first, or nothing when it can be both. */
export type TDateOrder = "day" | "month" | undefined;

export type TStatementLines = {
  lines: TBankLine[];
  /** Money that went out, or nothing at all */
  notIn: number;
  unread: number;
  otherCurrency: number;
};

const DELIMITERS = ["\t", ";", ",", "|"];
const LONGEST_TEXT = 500;
const ROWS_TO_LOOK_AT = 50;
// Totals at the end and odd rows don't count against a column
const MOST = 0.6;
const CENTURY = 2000;
const MONTHS = 12;

/** Cells between a delimiter. Quotes can hold delimiters, new lines and quotes. */
const splitCells = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [[]];
  let cell = "";
  let isQuoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (isQuoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') {
        cell += char;
        index++;
      } else isQuoted = false;
    } else if (char === '"' && !cell.trim()) {
      cell = "";
      isQuoted = true;
    } else if (char === delimiter || char === "\n") {
      rows[rows.length - 1].push(cell.trim());
      cell = "";
      if (char === "\n") rows.push([]);
    } else cell += char;
  }
  rows[rows.length - 1].push(cell.trim());
  return rows.filter((row) => row.some(Boolean));
};

const getUsual = (numbers: number[]): number => {
  const counts = new Map<number, number>();
  for (const number of numbers) counts.set(number, (counts.get(number) ?? 0) + 1);
  const [usual] = [...counts].reduce(
    (best, next) => (next[1] > best[1] || (next[1] === best[1] && next[0] > best[0]) ? next : best),
    [0, 0]
  );
  return usual;
};

/** The delimiter that gives the most rows the same number of columns. */
const readRows = (text: string): string[][] => {
  // Some programs start a file with an invisible mark
  const clean = text.replaceAll("\uFEFF", "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const options = DELIMITERS.map((delimiter) => {
    const rows = splitCells(clean, delimiter);
    const usual = getUsual(rows.map(({ length }) => length));
    return { rows, score: usual > 1 ? rows.filter(({ length }) => length === usual).length : 0 };
  });
  return options.reduce((best, option) => (option.score > best.score ? option : best)).rows;
};

// Three numbers with a dot, dash or slash between them, and maybe a time after. Matches "15.12.2026",
// "2026-12-15 10:30" and "3/4/27"; rejects "15.12" and "1.210,00".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cd%7B1%2C4%7D%29%28%5B.%5C%2F-%5D%29%5Cs%3F%28%5Cd%7B1%2C2%7D%29%5C2%5Cs%3F%28%5Cd%7B2%2C4%7D%29%28%3F%3A%5BT%5Cs%2C%5D.*%29%3F%24&flags=gm&testString=15.12.2026%0A2026-12-15%2010%3A30%0A3%2F4%2F27%0A15.12%0A1.210%2C00
const NUMBERS_DATE = /^(\d{1,4})([./-])\s?(\d{1,2})\2\s?(\d{2,4})(?:[T\s,].*)?$/;
// A year, month and day without anything between them. Matches "20261215"; rejects "20261315" and "2026121".
// https://regex101.com/?flavor=javascript&regex=%5E%2820%5Cd%7B2%7D%29%280%5B1-9%5D%7C1%5B0-2%5D%29%280%5B1-9%5D%7C%5B12%5D%5Cd%7C3%5B01%5D%29%24&flags=gm&testString=20261215%0A20261315%0A2026121
const PACKED_DATE = /^(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
// A month in letters with a day before or after it. Matches "15 Dec 2026" and "Dec 15, 2026"; rejects "Dec 2026".
// https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3A%28%5Cd%7B1%2C2%7D%29%5B.%5Cs-%5D%2B%29%3F%28%5Cp%7BL%7D%7B3%2C%7D%29%5B.%5Cs-%5D%2B%28%3F%3A%28%5Cd%7B1%2C2%7D%29%2C%3F%5Cs%2B%29%3F%28%5Cd%7B4%7D%29%24&flags=gmu&testString=15%20Dec%202026%0ADec%2015%2C%202026%0ADec%202026
const WORDS_DATE = /^(?:(\d{1,2})[.\s-]+)?(\p{L}{3,})[.\s-]+(?:(\d{1,2}),?\s+)?(\d{4})$/u;

/** One day as text for the server, or nothing when that day doesn't exist. */
const toDay = (year: number, month: number, day: number): string | undefined => {
  const date = new Date(Date.UTC(year < 100 ? CENTURY + year : year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : undefined;
};

/** The month that starts with these letters, in English or the reader's language. */
const readMonth = (word: string, locale: string): number => {
  const start = word.slice(0, 3).toLowerCase();
  for (const language of [locale, "en"]) {
    const { format } = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });
    const found = Array.from({ length: MONTHS }, (_, month) => format(Date.UTC(CENTURY, month, 1)).toLowerCase());
    const index = found.findIndex((name) => name.startsWith(start));
    if (index >= 0) return index + 1;
  }
  return 0;
};

/** The day in a cell, or nothing when it isn't one. `order` decides about "03/04/2027". */
export const readDate = (cell: string, order: TDateOrder, locale: string): string | undefined => {
  const packed = PACKED_DATE.exec(cell);
  if (packed) return toDay(Number(packed[1]), Number(packed[2]), Number(packed[3]));
  const words = WORDS_DATE.exec(cell);
  if (words) {
    const [, before, month, after, year] = words;
    return toDay(Number(year), readMonth(month, locale), Number(before ?? after ?? 0));
  }
  const numbers = NUMBERS_DATE.exec(cell);
  if (!numbers) return undefined;
  const [first, second, last] = [numbers[1], numbers[3], numbers[4]].map(Number);
  if (numbers[1].length > 2) return toDay(first, second, last);
  return order === "month" ? toDay(last, first, second) : (toDay(last, second, first) ?? toDay(last, first, second));
};

/** Whether a day comes before its month in these cells. Nothing when all of them can be both. */
const readOrder = (cells: string[]): { order: TDateOrder; unclear: string | undefined } => {
  let unclear: string | undefined;
  for (const cell of cells) {
    const [, start, mark, middle] = NUMBERS_DATE.exec(cell) ?? [];
    if (!start || start.length > 2) continue;
    // Nobody writes the month first with dots
    if (Number(start) > MONTHS || mark === ".") return { order: "day", unclear: undefined };
    if (Number(middle) > MONTHS) return { order: "month", unclear: undefined };
    if (Number(start) !== Number(middle)) unclear ??= cell;
  }
  return { order: unclear ? undefined : "day", unclear };
};

// A comma or a dot with one or two digits after it, at the end. Matches "1.210,00" and "9,5"; rejects "1.210".
// https://regex101.com/?flavor=javascript&regex=%5B.%2C%5D%28%3F%3D%5Cd%7B1%2C2%7D%5CD*%24%29&flags=gm&testString=1.210%2C00%0A9%2C5%0A1.210
const DECIMAL_MARK = /[.,](?=\d{1,2}\D*$)/;

/** How this column writes its numbers. One amount with cents tells it for all of them. */
const readSeparators = (cells: string[], usual: TSeparators): TSeparators => {
  for (const cell of cells) {
    const decimal = DECIMAL_MARK.exec(cell)?.[0];
    if (decimal) return { decimal, group: decimal === "," ? "." : "," };
  }
  return usual;
};

type TAmount = { amount: string; isOut: boolean };

/** An amount and whether it went out: "-95.50", "95,50-" and "(95.50)" did. */
const readAmount = (cell: string, separators: TSeparators): TAmount | undefined => {
  const isOut = /[-−(]/.test(cell);
  const amount = readNumber(cell.replace(/[-−+()]/g, ""), separators);
  return amount === undefined ? undefined : { amount, isOut };
};

const OUT_WORDS = new Set(["af", "debit", "debet", "débit", "débito", "dr", "d", "s", "soll", "out", "uit", "wn"]);
const IN_WORDS = new Set(["bij", "credit", "crédit", "crédito", "cr", "c", "h", "haben", "in", "ma"]);

// What banks call their columns, in a few languages. Matches "Betrag (EUR)" and "Amount"; rejects "Account".
// https://regex101.com/?flavor=javascript&regex=amount%7Cbetrag%7Cbedrag%7Cmontant%7Cimport%7Cvalor%7Ckwota%7C%C4%8D%C3%A1stka&flags=gmi&testString=Betrag%20%28EUR%29%0AAmount%0AAccount
const AMOUNT_TITLE = /amount|betrag|bedrag|montant|import|valor|kwota|částka|suma|сумма|сума|tutar|金額|金额|금액/i;
// Matches "Paid in" and "Gutschrift"; rejects "Paid out".
// https://regex101.com/?flavor=javascript&regex=credit%7C%5Cbin%5Cb%7Chaben%7Cgutschrift%7Ccr%C3%A9dit%7Cabono%7Centrat%7Cdeposit&flags=gmi&testString=Paid%20in%0AGutschrift%0APaid%20out
const IN_TITLE = /credit|\bin\b|haben|gutschrift|crédit|abono|entrat|deposit|入金|收入|입금/i;
// Matches "Paid out" and "Withdrawals"; rejects "Paid in".
// https://regex101.com/?flavor=javascript&regex=debit%7C%5Cbout%5Cb%7Csoll%7Clastschrift%7Cbelastung%7Cd%C3%A9bit%7Ccargo%7Cuscit%7Cwithdraw&flags=gmi&testString=Paid%20out%0AWithdrawals%0APaid%20in
const OUT_TITLE = /debit|\bout\b|soll|lastschrift|belastung|débit|cargo|uscit|withdraw|出金|支出|출금/i;
// What's left on the account, and no payment. Matches "Saldo nach Buchung" and "Balance"; rejects "Amount".
// https://regex101.com/?flavor=javascript&regex=balance%7Csaldo%7Csolde%7Czustatek%7Czostatok%7Csold%5Cb&flags=gmi&testString=Saldo%20nach%20Buchung%0ABalance%0AAmount
const BALANCE_TITLE = /balance|saldo|solde|zůstatek|zostatok|sold\b|баланс|остаток|bakiye|残高|余额|餘額|잔액/i;
// A code of three letters. Matches "EUR"; rejects "eur" and "EURO".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Z%5D%7B3%7D%24&flags=gm&testString=EUR%0Aeur%0AEURO
const CURRENCY_CODE = /^[A-Z]{3}$/;
// An account number: two letters, two digits, and 11 to 30 more. Matches "NL91ABNA0417164300"; rejects "INV-0042".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Z%5D%7B2%7D%5Cd%7B2%7D%5BA-Z0-9%5D%7B11%2C30%7D%24&flags=gm&testString=NL91ABNA0417164300%0AINV-0042
const ACCOUNT_NUMBER = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

const isCurrency = (cell: string): boolean =>
  CURRENCY_CODE.test(cell) && Intl.supportedValuesOf("currency").includes(cell);

/** Reads what someone pasted, or a file from their bank, and finds out which column is what. */
export const readStatement = (text: string, usual: TSeparators, locale: string): TStatement | undefined => {
  const all = readRows(text);
  const isDate = (cell: string) => readDate(cell, undefined, locale) !== undefined;
  const isAmount = (cell: string) => !isDate(cell) && readAmount(cell, usual) !== undefined;
  // Banks put the account and the period above the rows
  const start = all.findIndex((row) => row.some(isDate) && row.some(isAmount));
  if (start < 0) return undefined;
  const rows = all.slice(start);
  const above = all[start - 1];
  const titles = above && above.length >= rows[0].length - 1 && above.length > 1 ? above : undefined;

  const positions = rows.slice(0, ROWS_TO_LOOK_AT).reduce((most, { length }) => Math.max(most, length), 0);
  const cellsOf = (column: number) =>
    rows
      .slice(0, ROWS_TO_LOOK_AT)
      .map((row) => row[column] ?? "")
      .filter(Boolean);
  const find = (isIt: (cell: string) => boolean): number[] =>
    Array.from({ length: positions }, (_, column) => column).filter((column) => {
      const cells = cellsOf(column);
      return cells.length > 0 && cells.filter(isIt).length >= cells.length * MOST;
    });
  const titleOf = (column: number) => titles?.[column] ?? "";

  const dates = find(isDate);
  const [currency] = find(isCurrency);
  const [direction] = find((cell) => OUT_WORDS.has(cell.toLowerCase()) || IN_WORDS.has(cell.toLowerCase()));
  // Every amount has cents, a sign or a title that says so. Numbers without them are often references
  const numbers = find(isAmount).filter((column) => !BALANCE_TITLE.test(titleOf(column)));
  const looksLikeMoney = (column: number) =>
    AMOUNT_TITLE.test(titleOf(column)) ||
    IN_TITLE.test(titleOf(column)) ||
    OUT_TITLE.test(titleOf(column)) ||
    cellsOf(column).some((cell) => DECIMAL_MARK.test(cell) || /[-−+\p{Sc}]/u.test(cell));
  const money = numbers.filter(looksLikeMoney);
  const outs = money.filter((column) => OUT_TITLE.test(titleOf(column)) && !IN_TITLE.test(titleOf(column)));
  const ins = money.filter((column) => !outs.includes(column));
  const named = ins.filter((column) => AMOUNT_TITLE.test(titleOf(column)) || IN_TITLE.test(titleOf(column)));
  const amounts = named.length ? named : ins;
  const amount = amounts[0] ?? numbers[0];

  const isKnown = new Set([...dates, ...numbers, amount, currency, direction]);
  const texts = Array.from({ length: positions }, (_, column) => column).filter(
    (column) =>
      !isKnown.has(column) &&
      !BALANCE_TITLE.test(titleOf(column)) &&
      cellsOf(column).some((cell) => /\p{L}/u.test(cell) && !ACCOUNT_NUMBER.test(cell.replaceAll(" ", "")))
  );
  const codes = new Set(
    currency === undefined
      ? titles?.flatMap((title) => title.match(/\b[A-Z]{3}\b/g) ?? []).filter(isCurrency)
      : rows.map((row) => row[currency]).filter(Boolean)
  );

  return {
    titles,
    rows,
    columns: { date: dates[0], amount, out: outs[0], direction, currency, texts },
    isClear: dates.length > 0 && amounts.length === 1 && outs.length < 2 && texts.length > 0,
    currency: codes.size === 1 ? [...codes][0] : undefined,
  };
};

/** The date to ask about when the day and the month can be swapped. */
export const getUnclearDate = ({ rows }: TStatement, date: number | undefined): string | undefined =>
  date === undefined ? undefined : readOrder(rows.map((row) => row[date] ?? "")).unclear;

const cell = (row: string[], column: number | undefined): string => (column === undefined ? "" : (row[column] ?? ""));

type TReadOptions = { currency: string; order: TDateOrder; separators: TSeparators; locale: string };

/** The rows of money that came in. The others are only counted. */
export const readLines = (
  { rows }: Pick<TStatement, "rows">,
  columns: TStatementColumns,
  { currency, order, separators, locale }: TReadOptions
): TStatementLines => {
  const found: TStatementLines = { lines: [], notIn: 0, unread: 0, otherCurrency: 0 };
  const dateOrder = order ?? readOrder(rows.map((row) => cell(row, columns.date))).order;
  const both = rows.flatMap((row) => [cell(row, columns.amount), cell(row, columns.out)]);
  const ownSeparators = readSeparators(both, separators);

  for (const row of rows) {
    const date = readDate(cell(row, columns.date), dateOrder, locale);
    const paid = readAmount(cell(row, columns.amount), ownSeparators);
    const hasOut = Boolean(Number(readAmount(cell(row, columns.out), ownSeparators)?.amount ?? 0));
    const isOut = paid?.isOut || hasOut || OUT_WORDS.has(cell(row, columns.direction).toLowerCase());
    const code = cell(row, columns.currency);
    if (!date || (!paid && !hasOut)) found.unread++;
    else if (!paid || isOut || !Number(paid.amount)) found.notIn++;
    else if (code && code !== currency) found.otherCurrency++;
    else {
      const text = columns.texts
        .map((column) => cell(row, column))
        .filter((part) => part && !ACCOUNT_NUMBER.test(part.replaceAll(" ", "")))
        .join(" ");
      found.lines.push({ date, amount: paid.amount, text: text.slice(0, LONGEST_TEXT) });
    }
  }
  return found;
};
