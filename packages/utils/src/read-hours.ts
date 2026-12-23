/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** "ask": a bare number that's too big for hours. It may be minutes. */
export type TReadHours = { kind: "minutes" | "ask"; minutes: number } | { kind: "empty" } | { kind: "bad" };

/** What the reader's language calls hours and minutes, next to "h" and "m". */
export type THourUnits = { hour: readonly string[]; minute: readonly string[] };

const HOUR = 60;
const NOON = 12 * HOUR;
const DAY = 24 * HOUR;
const NO_UNITS: THourUnits = { hour: [], minute: [] };

const BAD: TReadHours = { kind: "bad" };

// A plain number: "1.5", "1,5", ".5" and "9" match, "1:30" and "-1" don't
// https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3A%5Cd%2B%28%3F%3A%5B.%2C%5D%5Cd%2B%29%3F%7C%5B.%2C%5D%5Cd%2B%29%24&flags=gm&testString=1.5%0A1%2C5%0A.5%0A9%0A1%3A30%0A-1
const NUMBER = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;

// Hours and minutes with a colon: "1:30" gives 1 and 30. "1:5" and "1:75" don't match
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cd%7B1%2C2%7D%29%3A%28%5B0-5%5D%5Cd%29%24&flags=gm&testString=1%3A30%0A1%3A5%0A1%3A75
const CLOCK = /^(\d{1,2}):([0-5]\d)$/;

// From one time to another: "9-10:30" and "9–17" match, "-1" and "9-" don't
// https://regex101.com/?flavor=javascript&regex=%5E%28%5B%5Cd%3A%5D%2B%29%5B-%E2%80%93%E2%80%94%5D%28%5B%5Cd%3A%5D%2B%29%24&flags=gm&testString=9-10%3A30%0A9%E2%80%9317%0A-1%0A9-
const SPAN = /^([\d:]+)[-–—]([\d:]+)$/;

// What means something in a pattern gets a backslash: "min." becomes "min\.", "h" stays
// https://regex101.com/?flavor=javascript&regex=%5B.*%2B%3F%5E%24%7B%7D%28%29%7C%5B%5C%5D%5C%5C%5D&flags=g&testString=min.%0Ah
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toNumber = (text: string) => Number(text.replace(",", "."));

/** A time of the day in minutes: "9" and "9:15". Undefined after midnight. */
const toTime = (text: string): number | undefined => {
  const [, hours, minutes] = CLOCK.exec(text.includes(":") ? text : `${text}:00`) ?? [];
  const time = Number(hours) * HOUR + Number(minutes);
  return time <= DAY ? time : undefined;
};

/** "9-5" is a day at work, "11-1" goes over noon, and "22-1" over midnight. */
const readSpan = (from: number | undefined, to: number | undefined): TReadHours => {
  if (from === undefined || to === undefined || from === to) return BAD;
  if (to > from) return { kind: "minutes", minutes: to - from };
  // Up to 12, the second time may be in the afternoon. There's no "am" or "pm"
  const isAfternoon = from < NOON + HOUR && to < NOON + HOUR && to + NOON > from;
  return { kind: "minutes", minutes: to + (isAfternoon ? NOON : DAY) - from };
};

const isDayOrLess = (minutes: number) => minutes >= 1 && minutes <= DAY;

/** "1h30", "1 h 30 min" and "90m", also with the letters of the reader's language. */
const readUnits = (text: string, units: THourUnits): TReadHours => {
  const either = (own: readonly string[], common: readonly string[]) =>
    [...own.map((unit) => unit.toLowerCase().replace(/\s/g, "")), ...common]
      .filter(Boolean)
      .toSorted((a, b) => b.length - a.length)
      .map(escape)
      .join("|");
  const hour = either(units.hour, ["h"]);
  const minute = either(units.minute, ["min", "m"]);
  // "1h30m" gives 1 and 30, "1.5h" gives 1.5, "90m" gives 90. "h" and "1x" don't match
  // https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3A%28%5B%5Cd.%2C%5D%2B%29h%29%3F%28%3F%3A%28%5Cd%2B%29%28%3F%3Amin%7Cm%29%3F%29%3F%24&flags=gm&testString=1h30m%0A1.5h%0A90m%0Ah%0A1x
  const pattern = new RegExp(`^(?:([\\d.,]+)(?:${hour}))?(?:(\\d+)(${minute})?)?$`);
  const [, hours, minutes, unit] = pattern.exec(text) ?? [];
  if (hours === undefined && !unit) return BAD;
  if (hours !== undefined && !NUMBER.test(hours)) return BAD;
  // "1.5h30" could mean two things, and "1h75" is a slip
  if (hours !== undefined && minutes !== undefined && (toNumber(hours) % 1 !== 0 || Number(minutes) >= HOUR))
    return BAD;
  const exact = toNumber(hours ?? "0") * HOUR + Number(minutes ?? 0);
  if (exact === 0) return { kind: "empty" };
  const total = Math.round(exact);
  return isDayOrLess(total) ? { kind: "minutes", minutes: total } : BAD;
};

const readNumber = (value: number): TReadHours => {
  if (value === 0) return { kind: "empty" };
  if (value > 24) return Number.isInteger(value) && value <= DAY ? { kind: "ask", minutes: value } : BAD;
  const minutes = Math.round(value * HOUR);
  return minutes ? { kind: "minutes", minutes } : BAD;
};

/**
 * Understands hours the way people type them: "1:30", "1h30", "1.5", "45m" and "9-10:30". Up to 24 hours. A bare
 * number is always hours, so 45 asks whether it's minutes.
 */
export const readHours = (typed: string, units: THourUnits = NO_UNITS): TReadHours => {
  // Full-width digits and signs become plain ones
  const text = typed.normalize("NFKC").toLowerCase().replace(/\s/g, "");
  if (!text) return { kind: "empty" };
  if (NUMBER.test(text)) return readNumber(toNumber(text));
  const clock = CLOCK.exec(text);
  if (clock) {
    const minutes = Number(clock[1]) * HOUR + Number(clock[2]);
    if (minutes === 0) return { kind: "empty" };
    return isDayOrLess(minutes) ? { kind: "minutes", minutes } : BAD;
  }
  const span = SPAN.exec(text);
  if (span) return readSpan(toTime(span[1] ?? ""), toTime(span[2] ?? ""));
  return readUnits(text, units);
};
