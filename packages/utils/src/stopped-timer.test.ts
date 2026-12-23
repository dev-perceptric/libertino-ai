/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { readStoppedAt } from "./stopped-timer";

/** A moment on the reader's own clock */
const at = (day: number, hours: number, minutes = 0, seconds = 0) => new Date(2026, 11, day, hours, minutes, seconds);

describe("readStoppedAt", () => {
  it.each([
    { name: "an hour before the pause counts too", before: 3600, since: at(21, 11), time: "17:30", minutes: 450 },
    { name: "past midnight", before: 0, since: at(21, 18), time: "01:15", minutes: 435 },
    { name: "the minute it started in", before: 0, since: at(21, 11, 0, 40), time: "11:00", minutes: 1 },
    { name: "the next morning, earlier than it started", before: 0, since: at(21, 11), time: "10:59", minutes: 1439 },
  ])("$name", ({ before, since, time, minutes }) => {
    const timer = { secondsBefore: before, runningSince: since.toISOString() };
    expect(readStoppedAt(timer, time, at(23, 9))?.minutes).toBe(minutes);
  });

  it("says when that was", () => {
    const timer = { secondsBefore: 0, runningSince: at(21, 18).toISOString() };
    expect(readStoppedAt(timer, "01:15", at(23, 9))?.stoppedAt).toEqual(at(22, 1, 15));
  });

  it("doesn't take a time that's still to come", () => {
    const timer = { secondsBefore: 0, runningSince: at(21, 8).toISOString() };
    expect(readStoppedAt(timer, "20:00", at(21, 19))).toBeUndefined();
    expect(readStoppedAt(timer, "07:00", at(21, 19))).toBeUndefined();
  });
});
