/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { describe, expect, it } from "vitest";
import { readHours } from "./read-hours";

const UNDERSTOOD: [minutes: number, typed: string[]][] = [
  [
    90,
    ["1:30", "1h30", "1h30m", "1 h 30", "1.5", "1,5", "1.5h", "90m", "9-10:30", "9 – 10:30", "1H 30MIN", "１：３０"],
  ],
  [45, ["45m", "9:15-10"]],
  [540, ["9"]],
  [1440, ["24", "24:00", "0-24", "1440m"]],
  [480, ["9-17", "9-5"]],
  [120, ["11-1"]],
  [180, ["22-1"]],
  [60, ["12-1", "1h"]],
  [30, [".5", "12:30-1"]],
  [960, ["17-9"]],
  [80, ["1,333"]],
  [6, ["0.1"]],
  [1, ["1m", "0:01"]],
];

describe("readHours", () => {
  it.each(UNDERSTOOD.flatMap(([minutes, typed]) => typed.map((text) => ({ text, minutes }))))(
    "reads $text as $minutes minutes",
    ({ text, minutes }) => {
      expect(readHours(text)).toEqual({ kind: "minutes", minutes });
    }
  );

  it.each([25, 45, 1440])("asks whether %i are minutes", (minutes) => {
    expect(readHours(String(minutes))).toEqual({ kind: "ask", minutes });
  });

  it.each(["", "  ", "0", "0:00", "0m", "0h"])("takes '%s' as empty", (text) => {
    expect(readHours(text)).toEqual({ kind: "empty" });
  });

  it.each([
    "1:75",
    "1:5",
    "-1",
    "9-9",
    "9-",
    "24.5",
    "24:30",
    "25-26",
    "25h",
    "1441",
    "1441m",
    "0.001",
    "two",
    "h",
    "1h75",
    "1.5h30",
    "1.2.3h",
    "1:30h",
  ])("doesn't understand '%s'", (text) => {
    expect(readHours(text)).toEqual({ kind: "bad" });
  });

  it("knows the letters of the reader's language", () => {
    const russian = { hour: ["ч"], minute: ["мин"] };
    expect(readHours("1 ч 30 мин", russian)).toEqual({ kind: "minutes", minutes: 90 });
    expect(readHours("45мин", russian)).toEqual({ kind: "minutes", minutes: 45 });
    // The common ones work everywhere
    expect(readHours("1h30", russian)).toEqual({ kind: "minutes", minutes: 90 });
    expect(readHours("1 ч")).toEqual({ kind: "bad" });
    expect(readHours("1時間30分", { hour: ["時間"], minute: ["分"] })).toEqual({ kind: "minutes", minutes: 90 });
  });
});
