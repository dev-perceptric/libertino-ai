/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { getHourlyCost } from "../src/hourly-cost";

describe("getHourlyCost", () => {
  it.each([
    { name: "a year of 40 hours a week", pay: 60000, per: "year", weeklyHours: 40, digits: 2, cost: 28.85 },
    { name: "a month of 38 hours a week", pay: 4000, per: "month", weeklyHours: 38, digits: 2, cost: 24.29 },
    { name: "a currency without cents", pay: 6000000, per: "year", weeklyHours: 40, digits: 0, cost: 2885 },
    { name: "no hours", pay: 60000, per: "year", weeklyHours: 0, digits: 2, cost: undefined },
    { name: "no pay", pay: 0, per: "year", weeklyHours: 40, digits: 2, cost: undefined },
    {
      name: "something that isn't a number",
      pay: Number.NaN,
      per: "year",
      weeklyHours: 40,
      digits: 2,
      cost: undefined,
    },
  ] as const)("$name", ({ cost, name: _name, ...salary }) => {
    expect(getHourlyCost(salary)).toBe(cost);
  });
});
