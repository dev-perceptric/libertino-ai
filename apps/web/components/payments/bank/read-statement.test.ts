/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/components/payments/bank/read-statement.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { getUnclearDate, readDate, readLines, readStatement } from "./read-statement";

const ENGLISH = { decimal: ".", group: "," };
const GERMAN = { decimal: ",", group: "." };

const read = (text: string, separators = ENGLISH, order?: "day" | "month", currency = "EUR") => {
  const statement = readStatement(text, separators, "en");
  assert.ok(statement);
  return { statement, ...readLines(statement, statement.columns, { currency, order, separators, locale: "en" }) };
};

test("commas, quotes and a balance", () => {
  const { statement, lines, notIn, unread } = read(
    [
      "Date,Description,Amount,Balance",
      '12/15/2026,"RIVERSIDE, INC INV-0042","1,200.00","5,200.00"',
      "12/16/2026,Office rent,-800.00,4400.00",
      '12/17/2026,"He said ""thanks""",95.5,4495.50',
      "Total,,495.50,",
    ].join("\r\n")
  );
  assert.equal(statement.isClear, true);
  assert.deepEqual(lines, [
    { date: "2026-12-15", amount: "1200.00", text: "RIVERSIDE, INC INV-0042" },
    { date: "2026-12-17", amount: "95.5", text: 'He said "thanks"' },
  ]);
  assert.deepEqual([notIn, unread], [1, 1]);
});

test("semicolons, German amounts and lines above the table", () => {
  const { statement, lines, notIn } = read(
    [
      "Kontonummer;DE02120300000000202051",
      "Zeitraum;01.12.2026 - 31.12.2026",
      "",
      "Buchungstag;Auftraggeber;IBAN;Verwendungszweck;Betrag (EUR)",
      "03.04.2027;Lumen GmbH;DE02120300000000202051;Rechnung INV-0007;1.210,00",
      "04.04.2027;Vermieter;DE02120300000000202051;Miete;-1.500,00",
      "05.04.2027;Lumen GmbH;DE02120300000000202051;Rest;1.210",
    ].join("\n"),
    ENGLISH
  );
  assert.equal(statement.isClear, true);
  assert.equal(statement.currency, "EUR");
  assert.deepEqual(lines, [
    { date: "2027-04-03", amount: "1210.00", text: "Lumen GmbH Rechnung INV-0007" },
    { date: "2027-04-05", amount: "1210", text: "Lumen GmbH Rest" },
  ]);
  assert.equal(notIn, 1);
});

test("pasted from a spreadsheet without titles", () => {
  const { statement, lines } = read("15 Dec 2026\tRiverside\t$1,200.00\nDec 16, 2026\tLumen\t$95.00");
  assert.equal(statement.isClear, true);
  assert.deepEqual(
    lines.map(({ date, amount }) => [date, amount]),
    [
      ["2026-12-15", "1200.00"],
      ["2026-12-16", "95.00"],
    ]
  );
});

test("a column for money in and one for money out", () => {
  const { statement, lines, notIn } = read(
    "Date,Paid out,Paid in,Details\n2026-12-15,,1200.00,Riverside\n2026-12-16,80.00,,Rent\n2026-12-17,0.00,50.00,Lumen"
  );
  assert.equal(statement.isClear, true);
  assert.deepEqual(
    lines.map(({ text }) => text),
    ["Riverside", "Lumen"]
  );
  assert.equal(notIn, 1);
});

test("a column that says in or out", () => {
  const { lines, notIn } = read(
    'Datum;Naam;Af Bij;Bedrag (EUR)\n20261215;Riverside;Bij;"1200,00"\n20261216;Huur;Af;"800,00"',
    GERMAN
  );
  assert.deepEqual(lines, [{ date: "2026-12-15", amount: "1200.00", text: "Riverside" }]);
  assert.equal(notIn, 1);
});

test("rows in another currency are counted apart", () => {
  const { statement, lines, otherCurrency } = read(
    "Date,Name,Amount,Currency\n2026-12-15,Riverside,10.00,EUR\n2026-12-15,Lumen,20.00,USD"
  );
  assert.equal(statement.currency, undefined);
  assert.deepEqual([lines.length, otherCurrency], [1, 1]);
});

test("asks about a date only when it can be two days", () => {
  const text = "Date,Name,Amount\n03/04/2027,Riverside,10.00\n05/04/2027,Lumen,20.00";
  const { statement } = read(text);
  assert.equal(getUnclearDate(statement, 0), "03/04/2027");
  assert.equal(read(text, ENGLISH, "month").lines[0].date, "2027-03-04");
  assert.equal(read(text, ENGLISH, "day").lines[0].date, "2027-04-03");

  const clear = read(`${text}\n03/28/2027,Lumen,5.00`);
  assert.equal(getUnclearDate(clear.statement, 0), undefined);
  assert.equal(clear.lines[0].date, "2027-03-04");
});

test("dates that don't exist and text that isn't a statement", () => {
  assert.equal(readDate("31.02.2027", undefined, "en"), undefined);
  assert.equal(readDate("1.210,00", undefined, "en"), undefined);
  assert.equal(readDate("15. Dezember 2026", undefined, "de"), "2026-12-15");
  assert.equal(readStatement("Hello there", ENGLISH, "en"), undefined);
  assert.equal(readStatement("", ENGLISH, "en"), undefined);
});
