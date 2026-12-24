/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const HOUR = 60;

// Hours with an optional unit, then optional minutes with theirs. A colon can stand between them.
// "7h 30m" → ("7", "h", "30", "m"), "7,5" → ("7,5"), "7:30" → ("7", ":", "30"); rejects "-3" and "7 8 9".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cd%2B%28%3F%3A%5B.%2C%5D%5Cd%2B%29%3F%29%5Cs%2A%28%3A%7C%5Cp%7BL%7D%2B%5C.%3F%29%3F%5Cs%2A%28%3F%3A%28%5Cd%7B1%2C2%7D%29%5Cs%2A%28%5Cp%7BL%7D%2B%5C.%3F%29%3F%29%3F%24&flags=gmu&testString=7h%2030m%0A7%2C5%0A7%3A30%0A-3%0A7%208%209
const TYPED = /^(\d+(?:[.,]\d+)?)\s*(:|\p{L}+\.?)?\s*(?:(\d{1,2})\s*(\p{L}+\.?)?)?$/u;

// How a unit for minutes starts in the languages of the app. Matches "min", "мин" and "分"; rejects "h" and "Std.".
// https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3A%5Bm%D0%BC%D1%85%E5%88%86%EB%B6%84%E1%83%AC%5D%7Cdk%7Cph%29&flags=gmiu&testString=min%0A%D0%BC%D0%B8%D0%BD%0A%E5%88%86%0Ah%0AStd.
const MINUTE_UNIT = /^(?:[mмх分분წ]|dk|ph)/iu;

// Three digits after a comma or a dot can be thousands or decimals. Matches "1,000"; rejects "7.5" and "1.25".
// https://regex101.com/?flavor=javascript&regex=%5B.%2C%5D%5Cd%7B3%7D%24&flags=gm&testString=1%2C000%0A7.5%0A1.25
const UNCLEAR = /[.,]\d{3}$/;

/**
 * Minutes for a plan as people type it: "8", "7.5", "7,5", "7h 30m" or "45m". Undefined when it isn't clear. A plan can
 * be far more than a day. For the hours of one day there's `readHours`.
 */
export const readPlannedHours = (text: string): number | undefined => {
  const [, first, unit, minutes] = TYPED.exec(text.trim()) ?? [];
  if (!first || UNCLEAR.test(first)) return undefined;
  const amount = Number(first.replace(",", "."));
  const isMinutes = Boolean(unit && MINUTE_UNIT.test(unit));
  if (minutes === undefined) return unit === ":" ? undefined : Math.round(isMinutes ? amount : amount * HOUR);
  // Two numbers are hours and minutes, and then half an hour is in the second one
  if (!unit || isMinutes || !Number.isInteger(amount) || Number(minutes) >= HOUR) return undefined;
  return amount * HOUR + Number(minutes);
};

/** What someone starts typing with, for the minutes that are saved. */
export const writePlannedHours = (total: number): string => {
  const hours = Math.floor(total / HOUR);
  const minutes = total % HOUR;
  if (!minutes) return `${hours}`;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};
