/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/components/budgets/retainer/terms.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TBudgetDetail, TBudgetLine } from "@plane/types";
import { getFeeChange, hasHours, isPausedOn } from "./terms";

const TODAY = "2026-06-10";
const BUDGET = {
  every: "month",
  state: "active",
  currency: "USD",
  starts_on: "2026-05-01",
  ends_on: null,
  paused_from: null,
  paused_until: null,
  is_first_by_day: false,
  period: { starts_on: "2026-06-01", ends_on: "2026-06-30", is_current: true },
} as unknown as TBudgetDetail;
const LINE = { billing: "hours", quantity: "40", price: "100", discount: "0" } as unknown as TBudgetLine;

test("a line that comes back brings its whole fee, like the server says", () => {
  const closed = { ...LINE, is_closed: true, month: undefined } as unknown as TBudgetLine;
  assert.deepEqual(getFeeChange(BUDGET, closed, { is_closed: false }), { before: "0.00", after: "4000.00" });
  // Without a month there's nothing to say about other changes
  assert.equal(getFeeChange(BUDGET, closed, { price: "120" }), undefined);
});

test("a new price changes the fee, and the same one doesn't", () => {
  const line = { ...LINE, month: { fee: "4000.00" } } as unknown as TBudgetLine;
  assert.deepEqual(getFeeChange(BUDGET, line, { price: "120" }), { before: "4000.00", after: "4800.00" });
  assert.equal(getFeeChange(BUDGET, line, { price: "100" }), undefined);
});

test("a chart needs hours in at least one month", () => {
  assert.equal(hasHours([]), false);
  assert.equal(hasHours([{ used_minutes: 0, available_minutes: null }]), false);
  assert.equal(hasHours([{ used_minutes: 0, available_minutes: 0 }]), false);
  assert.equal(hasHours([{ used_minutes: 0, available_minutes: 60 }]), true);
  assert.equal(hasHours([{ used_minutes: 5, available_minutes: null }]), true);
});

test("a pause counts from its first day until its last one", () => {
  const paused = { ...BUDGET, paused_from: "2026-06-10", paused_until: "2026-06-30" };
  assert.equal(isPausedOn(paused, TODAY), true);
  assert.equal(isPausedOn(paused, "2026-06-09"), false);
  assert.equal(isPausedOn(paused, "2026-07-01"), false);
  assert.equal(isPausedOn({ ...paused, paused_until: null }, "2027-01-01"), true);
  assert.equal(isPausedOn({ ...paused, state: "finished" }, TODAY), false);
});
