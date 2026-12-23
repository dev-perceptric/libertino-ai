/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isEqual, mapValues, sortBy, sum, times, unzipWith } from "lodash-es";
// plane imports
import type { TBooking, TBookingDays, TPlan, TPlanAnswer, TPlanProject, TPlanSpan } from "@plane/types";

const MS_IN_DAY = 24 * 60 * 60 * 1000;
const DAYS_IN_WEEK = 7;
/** Day 0, January 1 of 1970, was a Thursday. */
const WEEKDAY_OF_DAY_ZERO = 4;

/** Whole days since 1970. It counts in UTC, where the clocks never change, so every day is as wide as the next. */
export const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / MS_IN_DAY);

const toDay = (number: number): string => new Date(number * MS_IN_DAY).toISOString().slice(0, "YYYY-MM-DD".length);

export const addDays = (day: string, days: number): string => toDay(dayNumber(day) + days);

/** 0 is Sunday, like in the reader's settings. */
export const getWeekday = (day: string): number => (dayNumber(day) + WEEKDAY_OF_DAY_ZERO) % DAYS_IN_WEEK;

/** The first day of the week this day is in, for a week that starts on Sunday (0) to Saturday (6). */
export const getWeekStart = (day: string, startsOn: number): string =>
  addDays(day, -((getWeekday(day) - startsOn + DAYS_IN_WEEK) % DAYS_IN_WEEK));

/** Splits minutes evenly. What's left over goes on the first ones, like on the server. */
export const spread = (total: number, count: number): number[] =>
  times(count, (place) => Math.floor(total / count) + (place < total % count ? 1 : 0));

/** Someone's hours per day until the server has answered. Only days with room get any. */
export const previewHours = (how: Pick<TBooking, "divide" | "minutes">, room: readonly number[]): number[] => {
  const minutes = how.minutes ?? 0;
  if (how.divide === "full") return [...room];
  if (how.divide === "per_day") return room.map((day) => (day ? minutes : 0));
  const parts = spread(minutes, room.filter(Boolean).length);
  let next = 0;
  return room.map((day) => (day ? (parts[next++] ?? 0) : 0));
};

/** Minutes someone can work, and what's planned. Maybe-bookings are always apart. */
export type TDayLoad = { room: number; booked: number; maybe: number };

type TLoadRow = { room: readonly number[]; busy?: readonly number[]; busy_maybe?: readonly number[] };
type TLoadBooking = Pick<TBooking, "from" | "hours" | "is_firm">;

export const getDayLoads = (row: TLoadRow, bookings: readonly TLoadBooking[]): TDayLoad[] => {
  const loads = row.room.map((room, at) => ({
    room,
    booked: row.busy?.[at] ?? 0,
    maybe: row.busy_maybe?.[at] ?? 0,
  }));
  for (const { from, hours, is_firm: isFirm } of bookings)
    for (const [place, minutes] of hours.entries()) {
      const load = loads[from + place];
      if (load) load[isFirm ? "booked" : "maybe"] += minutes;
    }
  return loads;
};

export const sumLoads = (loads: readonly TDayLoad[]): TDayLoad => ({
  room: sum(loads.map((load) => load.room)),
  booked: sum(loads.map((load) => load.booked)),
  maybe: sum(loads.map((load) => load.maybe)),
});

/** The same days of several people as one row. */
export const addLoads = (rows: readonly (readonly TDayLoad[])[]): TDayLoad[] =>
  unzipWith([...rows], (...day: TDayLoad[]) => sumLoads(day));

export type TFill = "off" | "free" | "part" | "full" | "over";

export const getFill = ({ room, booked }: TDayLoad): TFill => {
  if (booked > room) return "over";
  if (!room) return "off";
  if (!booked) return "free";
  return booked === room ? "full" : "part";
};

/** What's free over all of these days together, where below zero is over, and how many days have too much by themselves. */
export const getBalance = (loads: readonly TDayLoad[]): { free: number; daysOver: number } => {
  const { room, booked } = sumLoads(loads);
  return { free: room - booked, daysOver: loads.filter((load) => getFill(load) === "over").length };
};

const getLastDay = ({ first, days }: TPlanSpan) => addDays(first, days - 1);

/** Which ends of a booking lie outside of the days on screen. Those can't be dragged, because nobody sees them. */
export const getCutEnds = (booking: TBookingDays, span: TPlanSpan): { start: boolean; end: boolean } => ({
  start: booking.first_day < span.first,
  end: booking.last_day > getLastDay(span),
});

/** Whether any of the project's own days are on screen. With one date missing, it goes on in that direction. */
export const isRunning = (project: Pick<TPlanProject, "first_day" | "last_day">, span: TPlanSpan): boolean =>
  Boolean(project.first_day ?? project.last_day) &&
  (project.first_day ?? span.first) <= getLastDay(span) &&
  (project.last_day ?? span.first) >= span.first;

/**
 * Moves a form on to a newer version of what it was filled from: what someone typed stays, the rest is new. Fields that
 * only make sense together, such as a first and a last day, stay together.
 */
export const takeOver = <TValues extends object>(
  typed: TValues,
  before: TValues,
  now: TValues,
  groups: readonly (readonly (keyof TValues)[])[] = []
): TValues =>
  mapValues(typed, (_, name) => {
    const key = name as keyof TValues;
    const together = groups.find((group) => group.includes(key)) ?? [key];
    return together.every((one) => isEqual(typed[one], before[one])) ? now[key] : typed[key];
  }) as TValues;

/** Gives every bar the first line where nothing is in its way. */
export const placeInLanes = <TBar extends { first: number; last: number }>(
  bars: readonly TBar[]
): (TBar & { lane: number })[] => {
  const lastOfLane: number[] = [];
  return sortBy(bars, ["first", ({ last }) => -last]).map((bar) => {
    const free = lastOfLane.findIndex((last) => last < bar.first);
    const lane = free < 0 ? lastOfLane.length : free;
    lastOfLane[lane] = bar.last;
    return Object.assign({}, bar, { lane });
  });
};

export type TDragKind = "move" | "start" | "end";

const DRAGS: Readonly<Record<TDragKind, (first: number, last: number, days: number) => [first: number, last: number]>> =
  {
    move: (first, last, days) => [first + days, last + days],
    start: (first, last, days) => [Math.min(first + days, last), last],
    end: (first, last, days) => [first, Math.max(last + days, first)],
  };

/** The days of a booking after dragging it or one of its ends. It never gets shorter than a day. */
export const dragDays = (kind: TDragKind, booking: TBookingDays, days: number): TBookingDays => {
  const [first, last] = DRAGS[kind](dayNumber(booking.first_day), dayNumber(booking.last_day), days);
  return { first_day: toDay(first), last_day: toDay(last) };
};

/** The plan after a change. What nobody touched stays the same object, so its rows aren't drawn again. */
export const applyPlanAnswer = (plan: TPlan, answer: Pick<TPlanAnswer, "bookings" | "removed" | "undo">): TPlan => {
  const removed = new Set(answer.removed);
  const changed = new Map(answer.bookings.map((booking) => [booking.id, booking]));
  const known = new Set(plan.bookings.map(({ id }) => id));
  const bookings = [
    ...plan.bookings.map((booking) => changed.get(booking.id) ?? booking),
    ...answer.bookings.filter(({ id }) => !known.has(id)),
  ];
  return {
    ...plan,
    undo: answer.undo,
    // A booking that moved out of the days on screen has no hours left in them
    bookings: bookings.filter(({ id, hours }) => hours.length > 0 && !removed.has(id)),
  };
};

type TBookingGuess = Partial<Pick<TBooking, "first_day" | "last_day" | "user_id" | "placeholder_id">>;

/** A placeholder without hours per week counts as eight hours, Monday to Friday. */
const FULL_DAY = 8 * 60;
const WEEKEND: ReadonlySet<number> = new Set([0, 6]);

/** Minutes someone can work on each day of the plan. */
const getRoom = (plan: TPlan, { user_id: userId, placeholder_id: placeholderId }: TBookingGuess): number[] => {
  const row = plan.people.find(({ id }) => id === userId) ?? plan.placeholders.find(({ id }) => id === placeholderId);
  return row?.room ?? times(plan.days, (place) => (WEEKEND.has(getWeekday(addDays(plan.first, place))) ? 0 : FULL_DAY));
};

/** How a booking will look on other days or with someone else, until the server has the real hours. */
export const guessBooking = (plan: TPlan, booking: TBooking, guess: TBookingGuess): TBooking => {
  const next = { ...booking, ...guess };
  const from = Math.max(0, dayNumber(next.first_day) - dayNumber(plan.first));
  const until = Math.min(plan.days, dayNumber(next.last_day) - dayNumber(plan.first) + 1);
  return { ...next, from, hours: previewHours(next, getRoom(plan, next).slice(from, Math.max(from, until))) };
};

type TPlanRights = Pick<TPlan, "can" | "projects">;

/** Someone who may only book themselves has projects to book on too, so `can.book` alone doesn't tell. */
export const canBookOthers = (plan: TPlanRights): boolean =>
  plan.projects.some((project) => project.can_book && project.is_open && !project.only_self);

export const canBookOn = (plan: TPlanRights, rowId: string, readerId: string | undefined): boolean =>
  rowId === readerId ? plan.can.book || plan.can.book_self : canBookOthers(plan);
