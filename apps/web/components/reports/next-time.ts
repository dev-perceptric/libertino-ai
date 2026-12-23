/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TReportSchedule } from "@plane/types";

type TRhythm = Pick<TReportSchedule, "every" | "weekday" | "day" | "time">;

// Longer than any month, so the day always comes by
const MOST_DAYS = 62;
const DAYS_IN_WEEK = 7;

/** What the clock on a wall says there right now, written down as if it were UTC. */
const getWallClock = (timeZone: string): Date => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
      .formatToParts(new Date())
      .map(({ type, value }) => [type, Number(value)])
  );
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
};

const isTheDay = ({ every, weekday, day }: TRhythm, date: Date) => {
  // Monday is 0 for a schedule, and 1 for a date
  if (every === "week") return (date.getUTCDay() + DAYS_IN_WEEK - 1) % DAYS_IN_WEEK === weekday;
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  return every === "day" || date.getUTCDate() === Math.min(day, lastDay);
};

/** When a report goes out next, on the workspace's clock but written as UTC. The server has the final word. */
export const getNextTime = (rhythm: TRhythm, timeZone: string): Date | undefined => {
  const now = getWallClock(timeZone);
  const [hours, minutes] = rhythm.time.split(":").map(Number);
  return Array.from(
    { length: MOST_DAYS },
    (_, ahead) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ahead, hours, minutes))
  ).find((moment) => moment > now && isTheDay(rhythm, moment));
};
