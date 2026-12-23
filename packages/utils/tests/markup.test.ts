/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { addMarkup } from "../src/markup";

describe("addMarkup", () => {
  it.each([
    { amount: 500, percent: 20, digits: 2, paid: 600 },
    { amount: 19.99, percent: 0, digits: 2, paid: 19.99 },
    { amount: 1.05, percent: 10, digits: 2, paid: 1.16 },
    { amount: 333, percent: 12.5, digits: 0, paid: 375 },
  ])("$amount and $percent% is $paid", ({ amount, percent, digits, paid }) => {
    expect(addMarkup(amount, percent, digits)).toBe(paid);
  });
});
