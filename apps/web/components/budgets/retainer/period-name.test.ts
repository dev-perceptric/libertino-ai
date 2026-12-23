/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --test ../../apps/web/components/budgets/retainer/period-name.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { getPeriodName, getPeriodOf, getPeriodsFrom } from "./period-name";

const JUNE = { starts_on: "2026-06-01", ends_on: "2026-06-30" };
const WEEK = { starts_on: "2026-06-01", ends_on: "2026-06-07" };
const QUARTER = { starts_on: "2026-04-01", ends_on: "2026-06-30" };
const YEAR = { starts_on: "2026-01-01", ends_on: "2026-12-31" };

// Intl puts thin spaces around a dash, and which ones depends on the version of its data
const plain = (text: string) => text.replace(/\s/g, " ");

test("a period has a name in the reader's language", () => {
  assert.deepEqual(
    ["en", "de", "ja"].map((locale) => [
      plain(getPeriodName(JUNE, "month", locale)),
      plain(getPeriodName(WEEK, "week", locale)),
      plain(getPeriodName(QUARTER, "quarter", locale)),
      plain(getPeriodName(YEAR, "year", locale)),
    ]),
    [
      ["June 2026", "Jun 1 – 7, 2026", "Apr – Jun 2026", "2026"],
      ["Juni 2026", "1.–7. Juni 2026", "Apr.–Juni 2026", "2026"],
      ["2026年6月", "2026/06/01～2026/06/07", "2026/04～2026/06", "2026年"],
    ]
  );
});

test("a sentence about this year leaves the year out", () => {
  assert.equal(getPeriodName(JUNE, "month", "en", 2026), "June");
  assert.equal(getPeriodName(JUNE, "month", "en", 2027), "June 2026");
  assert.equal(plain(getPeriodName(WEEK, "week", "en", 2026)), "Jun 1 – 7");
  assert.equal(plain(getPeriodName(QUARTER, "quarter", "en", 2026)), "Apr – Jun");
  assert.equal(getPeriodName(YEAR, "year", "en", 2026), "2026");
});

test("a week over the end of a year names both", () => {
  const week = getPeriodOf("2027-01-01", "week");
  assert.deepEqual(week, { starts_on: "2026-12-28", ends_on: "2027-01-03" });
  assert.equal(plain(getPeriodName(week, "week", "en", 2026)), "Dec 28, 2026 – Jan 3, 2027");
});

test("a first month that starts halfway is still that month", () => {
  assert.equal(getPeriodName({ starts_on: "2026-06-10", ends_on: "2026-06-30" }, "month", "en"), "June 2026");
});

test("periods follow each other", () => {
  assert.deepEqual(getPeriodOf("2026-06-07", "week"), WEEK);
  assert.deepEqual(getPeriodOf("2026-05-20", "quarter"), QUARTER);
  assert.deepEqual(getPeriodOf("2026-05-20", "year"), YEAR);
  assert.deepEqual(
    getPeriodsFrom("2026-12-15", "month", 3).map(({ starts_on }) => starts_on),
    ["2026-12-01", "2027-01-01", "2027-02-01"]
  );
  assert.equal(getPeriodOf("2028-02-10", "month").ends_on, "2028-02-29");
});
