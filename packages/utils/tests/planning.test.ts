/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { TBooking, TPlan } from "@plane/types";
import {
  addDays,
  applyPlanAnswer,
  canBookOn,
  dayNumber,
  dragDays,
  getBalance,
  getCutEnds,
  getDayLoads,
  getFill,
  getWeekStart,
  guessBooking,
  isRunning,
  placeInLanes,
  previewHours,
  spread,
  sumLoads,
  takeOver,
} from "../src/planning";

const DAY = 480;
/** Monday January 4 to Sunday January 10, 2027. January 6 is a holiday and Ana is off on January 8. */
const ANA = [DAY, DAY, 0, DAY, 0, 0, 0];
const MARCO = [DAY, DAY, 0, DAY, DAY, 0, 0];
const TO_FRIDAY = 5;

const booking = (hours: number[], is_firm = true, from = 0) => ({ from, hours, is_firm });

describe("previewHours", () => {
  it.each([
    { name: "full days", divide: "full", minutes: null, hours: [480, 480, 0, 480, 0] },
    { name: "the spec's 30 hours", divide: "per_day", minutes: 600, hours: [600, 600, 0, 600, 0] },
    { name: "a total that fits evenly", divide: "total", minutes: 1200, hours: [400, 400, 0, 400, 0] },
    { name: "a total with a rest", divide: "total", minutes: 1000, hours: [334, 333, 0, 333, 0] },
  ] as const)("$name", ({ divide, minutes, hours }) => {
    expect(previewHours({ divide, minutes }, ANA.slice(0, TO_FRIDAY))).toEqual(hours);
  });

  it("gives half a day off half the hours", () => {
    const room = [480, 480, 0, 480, 240];
    expect(previewHours({ divide: "full", minutes: null }, room)).toEqual(room);
    expect(previewHours({ divide: "per_day", minutes: 480 }, room)).toEqual([480, 480, 0, 480, 480]);
  });

  it("has nothing to give without a working day", () => {
    expect(previewHours({ divide: "total", minutes: 600 }, [0, 0])).toEqual([0, 0]);
  });
});

describe("spread", () => {
  it.each([
    { total: 3, count: 5, parts: [1, 1, 1, 0, 0] },
    { total: 1200, count: 5, parts: [240, 240, 240, 240, 240] },
    { total: 100, count: 3, parts: [34, 33, 33] },
    { total: 100, count: 0, parts: [] },
  ])("$total over $count", ({ total, count, parts }) => {
    expect(spread(total, count)).toEqual(parts);
  });
});

describe("getDayLoads and sumLoads", () => {
  it("adds up Ana's week: 30 hours in 24 is 6 over", () => {
    const loads = getDayLoads({ room: ANA }, [booking([600, 600, 0, 600, 0])]);
    expect(sumLoads(loads)).toEqual({ room: 1440, booked: 1800, maybe: 0 });
  });

  it("counts maybe apart", () => {
    const loads = getDayLoads({ room: ANA }, [booking([480, 480, 0, 480, 0], false)]);
    expect(sumLoads(loads)).toEqual({ room: 1440, booked: 0, maybe: 1440 });
  });

  it("adds private work and starts bookings where they begin", () => {
    const loads = getDayLoads({ room: ANA, busy: [60, 0, 0, 0, 0, 0, 0], busy_maybe: [0, 30, 0, 0, 0, 0, 0] }, [
      booking([120], true, 1),
      booking([240, 0], false, 3),
    ]);
    expect(loads.slice(0, 4)).toEqual([
      { room: 480, booked: 60, maybe: 0 },
      { room: 480, booked: 120, maybe: 30 },
      { room: 0, booked: 0, maybe: 0 },
      { room: 480, booked: 0, maybe: 240 },
    ]);
  });

  it("adds up the team", () => {
    const ana = getDayLoads({ room: ANA }, [booking([600, 600, 0, 600, 0])]);
    const marco = getDayLoads({ room: MARCO }, [booking([480])]);
    const team = sumLoads([...ana, ...marco]);
    expect(team).toEqual({ room: 3360, booked: 2280, maybe: 0 });
    expect(team.room - team.booked).toBe(1080);
  });
});

describe("getFill", () => {
  it.each([
    { booked: 0, room: 0, fill: "off" },
    { booked: 0, room: 480, fill: "free" },
    { booked: 240, room: 480, fill: "part" },
    { booked: 480, room: 480, fill: "full" },
    { booked: 600, room: 480, fill: "over" },
    { booked: 60, room: 0, fill: "over" },
  ])("$booked of $room is $fill", ({ booked, room, fill }) => {
    expect(getFill({ booked, room, maybe: 0 })).toBe(fill);
  });

  it("is only free while just maybe-bookings are there", () => {
    expect(getFill({ booked: 0, room: 480, maybe: 480 })).toBe("free");
  });
});

describe("getBalance", () => {
  const week = [DAY, DAY, DAY, DAY, DAY, 0, 0];

  it.each([
    { name: "24 hours on Monday leave 16 in the week", hours: [1440], free: 960, daysOver: 1 },
    { name: "20 hours leave 20", hours: [240, 240, 240, 240, 240], free: 1200, daysOver: 0 },
    { name: "a full week", hours: [480, 480, 480, 480, 480], free: 0, daysOver: 0 },
    { name: "less than nothing is over", hours: [600, 600, 480, 480, 480], free: -240, daysOver: 2 },
    { name: "work on a day off", hours: [0, 0, 0, 0, 0, 60], free: 2340, daysOver: 1 },
  ])("$name", ({ hours, free, daysOver }) => {
    expect(getBalance(getDayLoads({ room: week }, [booking(hours)]))).toEqual({ free, daysOver });
  });

  it("doesn't count maybe-bookings", () => {
    expect(getBalance(getDayLoads({ room: week }, [booking([1440], false)]))).toEqual({ free: 2400, daysOver: 0 });
  });
});

describe("what's on screen", () => {
  const span = { first: "2027-01-18", days: 14 };

  it.each([
    { first_day: "2027-01-04", last_day: "2027-01-22", start: true, end: false },
    { first_day: "2027-01-18", last_day: "2027-01-31", start: false, end: false },
    { first_day: "2027-01-31", last_day: "2027-02-01", start: false, end: true },
    { first_day: "2027-01-01", last_day: "2027-03-01", start: true, end: true },
  ])("$first_day to $last_day is cut off: $start, $end", ({ first_day, last_day, start, end }) => {
    expect(getCutEnds({ first_day, last_day }, span)).toEqual({ start, end });
  });

  it.each([
    { first_day: "2027-01-04", last_day: "2027-01-18", runs: true },
    { first_day: "2027-01-31", last_day: "2027-04-01", runs: true },
    { first_day: "2027-01-04", last_day: "2027-01-17", runs: false },
    { first_day: "2027-02-01", last_day: null, runs: false },
    { first_day: "2026-12-01", last_day: null, runs: true },
    { first_day: null, last_day: "2027-01-20", runs: true },
    { first_day: null, last_day: null, runs: false },
  ])("a project from $first_day to $last_day runs: $runs", ({ first_day, last_day, runs }) => {
    expect(isRunning({ first_day, last_day }, span)).toBe(runs);
  });
});

describe("takeOver", () => {
  const before = { ids: ["ana"], first_day: "2027-01-04", last_day: "2027-01-08", note: "a" };
  const now = { ...before, ids: ["ana"], first_day: "2027-01-11", last_day: "2027-01-15", note: "b" };

  it("keeps what was typed and takes the rest from the newer one", () => {
    expect(takeOver({ ...before, note: "typed" }, before, now)).toEqual({ ...now, note: "typed" });
    expect(takeOver({ ...before, ids: ["marco"] }, before, now)).toEqual({ ...now, ids: ["marco"] });
  });

  it("doesn't mix what belongs together", () => {
    const typed = { ...before, last_day: "2027-01-06" };
    expect(takeOver(typed, before, now, [["first_day", "last_day"]])).toEqual({ ...typed, note: "b" });
  });
});

describe("placeInLanes", () => {
  it("puts bars that overlap below each other", () => {
    const lanes = placeInLanes([
      { id: "a", first: 0, last: 4 },
      { id: "b", first: 1, last: 2 },
      { id: "c", first: 2, last: 6 },
    ]);
    expect(lanes.map(({ id, lane }) => [id, lane])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
  });

  it("uses a lane again once it's free", () => {
    const lanes = placeInLanes([
      { id: "a", first: 0, last: 1 },
      { id: "b", first: 1, last: 5 },
      { id: "c", first: 2, last: 3 },
    ]);
    expect(lanes.map(({ lane }) => lane)).toEqual([0, 1, 0]);
  });
});

describe("dragDays", () => {
  const days = { first_day: "2027-01-04", last_day: "2027-01-08" };

  it.each([
    { kind: "move", by: 7, first_day: "2027-01-11", last_day: "2027-01-15" },
    { kind: "start", by: -2, first_day: "2027-01-02", last_day: "2027-01-08" },
    { kind: "end", by: 1, first_day: "2027-01-04", last_day: "2027-01-09" },
    { kind: "start", by: 30, first_day: "2027-01-08", last_day: "2027-01-08" },
    { kind: "end", by: -30, first_day: "2027-01-04", last_day: "2027-01-04" },
  ] as const)("$kind by $by", ({ kind, by, first_day, last_day }) => {
    expect(dragDays(kind, days, by)).toEqual({ first_day, last_day });
  });
});

describe("days", () => {
  it.each([
    { day: "2027-01-06", starts: 1, start: "2027-01-04" },
    { day: "2027-01-06", starts: 0, start: "2027-01-03" },
    { day: "2027-01-06", starts: 6, start: "2027-01-02" },
    { day: "2027-01-04", starts: 1, start: "2027-01-04" },
  ])("the week of $day that starts on $starts", ({ day, starts, start }) => {
    expect(getWeekStart(day, starts)).toBe(start);
  });

  const zone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = zone;
  });

  it.each([
    { tz: "Europe/Berlin", first: "2027-03-26", last: "2027-03-30" },
    { tz: "Europe/Berlin", first: "2027-10-29", last: "2027-11-02" },
    { tz: "America/New_York", first: "2027-03-12", last: "2027-03-16" },
    { tz: "America/New_York", first: "2027-11-05", last: "2027-11-09" },
  ])("keeps its width when the clocks change: $tz, $first", ({ tz, first, last }) => {
    process.env.TZ = tz;
    expect(dayNumber(last) - dayNumber(first)).toBe(4);
    expect(addDays(first, 4)).toBe(last);
    expect(dragDays("move", { first_day: first, last_day: last }, 7)).toEqual({
      first_day: addDays(first, 7),
      last_day: addDays(last, 7),
    });
  });
});

describe("the plan after a change", () => {
  const ana = { id: "ana", name: "Ana", avatar_url: null, has_left: false, busy: [], busy_maybe: [], off: [] };
  const first: TBooking = {
    id: "first",
    version: "1",
    user_id: "ana",
    placeholder_id: null,
    project_id: "web",
    work_item: null,
    first_day: "2027-01-04",
    last_day: "2027-01-05",
    divide: "full",
    minutes: null,
    all_minutes: 960,
    is_firm: true,
    note: "",
    series_id: null,
    can_change: true,
    from: 0,
    hours: [480, 480],
    away_days: 0,
  };
  const other: TBooking = { ...first, id: "other" };
  const plan: TPlan = {
    first: "2027-01-04",
    days: 7,
    can: { book: true, book_self: false, manage: true },
    settings: { can_book_self: false, shows_maybe: true },
    people: [{ ...ana, room: ANA }],
    placeholders: [
      {
        id: "designer",
        name: "Designer",
        role: "",
        color: "",
        minutes_per_week: null,
        room: null,
        busy: [],
        busy_maybe: [],
      },
    ],
    projects: [],
    clients: [],
    bookings: [first, other],
    undo: null,
  };
  const undo = { id: "undo", action: "move", count: 1 } as const;

  it("puts in what changed and leaves the rest alone", () => {
    const moved = { ...first, from: 1 };
    const added = { ...first, id: "added" };
    const next = applyPlanAnswer(plan, { bookings: [moved, added], removed: [], undo });
    expect(next.bookings.map(({ id }) => id)).toEqual(["first", "other", "added"]);
    expect(next.bookings[0]).toBe(moved);
    expect(next.bookings[1]).toBe(other);
    expect(next.undo).toBe(undo);
  });

  it("drops what was deleted or moved out of sight", () => {
    const gone = { ...first, hours: [] };
    expect(applyPlanAnswer(plan, { bookings: [gone], removed: ["other"], undo }).bookings).toEqual([]);
  });

  it.each([
    {
      name: "later, over a holiday",
      guess: { first_day: "2027-01-05", last_day: "2027-01-07" },
      from: 1,
      hours: [480, 0, 480],
    },
    {
      name: "into sight from before",
      guess: { first_day: "2027-01-01", last_day: "2027-01-04" },
      from: 0,
      hours: [480],
    },
    { name: "out of sight", guess: { first_day: "2027-02-01", last_day: "2027-02-02" }, from: 28, hours: [] },
    { name: "to a placeholder", guess: { user_id: null, placeholder_id: "designer" }, from: 0, hours: [480, 480] },
    {
      name: "to a placeholder over a weekend",
      guess: { user_id: null, placeholder_id: "designer", first_day: "2027-01-08", last_day: "2027-01-12" },
      from: 4,
      hours: [480, 0, 0],
    },
  ])("guesses $name", ({ guess, from, hours }) => {
    expect(guessBooking(plan, first, guess)).toMatchObject({ ...guess, from, hours });
  });
});

const project = (only_self: boolean, can_book = true, is_open = true) => ({ can_book, is_open, only_self });

describe("canBookOn", () => {
  it.each([
    {
      name: "books only themselves",
      can: { book: true, book_self: true },
      projects: [project(true)],
      own: true,
      other: false,
    },
    {
      name: "runs one project",
      can: { book: true, book_self: false },
      projects: [project(true), project(false)],
      own: true,
      other: true,
    },
    {
      name: "runs a closed project",
      can: { book: false, book_self: false },
      projects: [project(false, true, false)],
      own: false,
      other: false,
    },
    {
      name: "books nobody",
      can: { book: false, book_self: false },
      projects: [project(false, false)],
      own: false,
      other: false,
    },
  ])("someone who $name", ({ can, projects, own, other }) => {
    const plan = { can: { ...can, manage: false }, projects } as unknown as TPlan;
    expect([canBookOn(plan, "marco", "marco"), canBookOn(plan, "ana", "marco")]).toEqual([own, other]);
  });
});
