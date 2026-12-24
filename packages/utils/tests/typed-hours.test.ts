/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { readPlannedHours, writePlannedHours } from "../src/typed-hours";

describe("readPlannedHours", () => {
  it.each([
    ["8", 480],
    ["7.5", 450],
    ["7,5", 450],
    [" 7h 30m ", 450],
    ["7h30", 450],
    ["7:30", 450],
    ["7 Std. 30 Min.", 450],
    ["7小时30分", 450],
    ["45m", 45],
    ["45 мин", 45],
    ["45 dk", 45],
    ["7 giờ 30 phút", 450],
    ["1.25h", 75],
    ["0", 0],
  ])("reads %s as %i minutes", (text, minutes) => {
    expect(readPlannedHours(text)).toBe(minutes);
  });

  it.each(["", "eight", "-3", "7h 75m", "1,000", "1.5h 30m", "7 8 9", "h"])("doesn't guess what %j means", (text) => {
    expect(readPlannedHours(text)).toBeUndefined();
  });
});

describe("writePlannedHours", () => {
  it.each([
    [480, "8"],
    [450, "7h 30m"],
    [45, "45m"],
  ])("writes %i minutes as %s, which can be read again", (minutes, text) => {
    expect(writePlannedHours(minutes)).toBe(text);
    expect(readPlannedHours(text)).toBe(minutes);
  });
});
