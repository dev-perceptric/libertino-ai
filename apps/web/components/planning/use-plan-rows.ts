/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { groupBy, sortBy, times } from "lodash-es";
// plane imports
import type { TBooking, TDayOff, TPlan, TPlanPerson, TPlanPlaceholder, TPlanProject } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { addLoads, getBalance, getDayLoads, isRunning, placeInLanes, sumLoads } from "@plane/utils";
// local imports
import { getRowId } from "./helper";
import type { TPlanViewState } from "./use-plan-view";

/** Something with a line of its own below the hours: a booking, work on a private project, or days off. */
export type TBar = {
  first: number;
  last: number;
  lane: number;
  key: string;
} & ({ kind: "booking"; booking: TBooking } | { kind: "busy" | "busy_maybe" | "time_off" });

export type TPlanRow = {
  /** One of a kind on the board. By project, someone can have several rows. */
  key: string;
  /** Of the person or the placeholder. */
  id: string;
  /** The project this row is under. */
  projectId: string | null;
  name: string;
  person: TPlanPerson | null;
  placeholder: TPlanPlaceholder | null;
  off: readonly TDayOff[];
  /** False for a placeholder without hours per week: there's nothing to compare with. */
  hasRoom: boolean;
  /** All of their work, also what this row or the filters leave out. */
  loads: readonly TDayLoad[];
  bars: readonly TBar[];
  lanes: number;
  /** The projects that were asked for. Bars of others are lighter. */
  shown: ReadonlySet<string> | null;
};

export type TPlanGroup = {
  project: TPlanProject;
  /** Only the hours on this project. */
  loads: readonly TDayLoad[];
  rows: readonly TPlanRow[];
};

export type TPlanRows = {
  rows: readonly TPlanRow[];
  /** Null while the board is by person. */
  groups: readonly TPlanGroup[] | null;
  team: readonly TDayLoad[];
  people: number;
  /** The hours of placeholders, which aren't in the sum of the team. */
  placeholders: readonly TDayLoad[];
};

/** Days next to each other with something on them. Days off in between don't break it up. */
const getRuns = (minutes: readonly number[], loads: readonly TDayLoad[]) => {
  const runs: { first: number; last: number }[] = [];
  let isOpen = false;
  for (const [at, value] of minutes.entries()) {
    const run = runs.at(-1);
    if (value && isOpen && run) run.last = at;
    else if (value) runs.push({ first: at, last: at });
    isOpen = Boolean(value) || (isOpen && !loads[at]?.room);
  }
  return runs;
};

type TNewBar = TBar extends infer TKind ? (TKind extends TBar ? Omit<TKind, "lane"> : never) : never;

const getBars = (row: TPlanPerson | TPlanPlaceholder, bookings: readonly TBooking[], loads: readonly TDayLoad[]) => {
  const off = "off" in row ? row.off.filter(({ kind }) => kind === "time_off") : [];
  const offDays = times(loads.length, () => 0);
  for (const { at, minutes } of off) offDays[at] = minutes;
  const hidden = [
    { kind: "time_off", minutes: offDays },
    { kind: "busy", minutes: row.busy },
    { kind: "busy_maybe", minutes: row.busy_maybe },
  ] as const;
  const bars: TNewBar[] = [
    ...hidden.flatMap(({ kind, minutes }) =>
      getRuns(minutes, loads).map(({ first, last }) => ({ kind, first, last, key: `${kind}-${first}` }))
    ),
    ...bookings.map((booking) => ({
      kind: "booking" as const,
      booking,
      key: booking.id,
      first: booking.from,
      last: booking.from + booking.hours.length - 1,
    })),
  ];
  return placeInLanes(bars) as TBar[];
};

/** Everything the board shows, worked out from the plan and how the reader looks at it. */
export const getPlanRows = (plan: TPlan, view: TPlanViewState): TPlanRows => {
  const bookingsOf = groupBy(plan.bookings, getRowId);
  const isAsked = (project: TPlanProject) =>
    (!view.project_ids.length || view.project_ids.includes(project.id)) &&
    (!view.client_ids.length || project.client_ids.some((id) => view.client_ids.includes(id)));
  const shown =
    view.project_ids.length || view.client_ids.length
      ? new Set(plan.projects.filter(isAsked).map(({ id }) => id))
      : null;
  const isShown = (booking: TBooking) => !shown || shown.has(booking.project_id);

  const toRow = (source: TPlanPerson | TPlanPlaceholder): TPlanRow => {
    const bookings = bookingsOf[source.id] ?? [];
    const loads = getDayLoads({ ...source, room: source.room ?? times(plan.days, () => 0) }, bookings);
    const bars = getBars(source, bookings, loads);
    const isPerson = "off" in source;
    return {
      key: source.id,
      id: source.id,
      projectId: null,
      name: source.name,
      person: isPerson ? source : null,
      placeholder: isPerson ? null : source,
      off: isPerson ? source.off : [],
      hasRoom: source.room !== null,
      loads,
      bars,
      lanes: countLanes(bars),
      shown,
    };
  };

  const isPicked = ({ id }: { id: string }) => !view.person_ids.length || view.person_ids.includes(id);
  const hasShown = ({ id }: { id: string }) => !shown || (bookingsOf[id] ?? []).some(isShown);
  const sorted = (rows: TPlanRow[]) =>
    view.sort === "free" ? sortBy(rows, (row) => -getBalance(row.loads).free) : rows;
  const everyone = sorted(plan.people.filter(isPicked).map(toRow));
  const standIns = sorted(plan.placeholders.filter(isPicked).map(toRow));
  const people = everyone.filter(hasShown);
  const placeholders = standIns.filter(hasShown);
  const rows = [...people, ...placeholders];

  return {
    rows,
    groups: view.by === "project" ? getGroups(plan, view, rows, shown) : null,
    team: addLoads(people.map(({ loads }) => loads)),
    people: people.length,
    placeholders: addLoads(placeholders.map(({ loads }) => loads)),
  };
};

const countLanes = (bars: readonly TBar[]) => bars.reduce((most, { lane }) => Math.max(most, lane + 1), 0);

const isOn = (projectId: string) => (bar: TBar) => bar.kind === "booking" && bar.booking.project_id === projectId;

const getGroups = (
  plan: TPlan,
  view: TPlanViewState,
  rows: readonly TPlanRow[],
  shown: ReadonlySet<string> | null
): TPlanGroup[] => {
  const onProject = groupBy(plan.bookings, "project_id");
  const noRoom = times(plan.days, () => 0);
  // One that runs now without anyone on it still needs people. With people picked, it's about what those do
  const needsPeople = (project: TPlanProject) => !view.person_ids.length && project.is_open && isRunning(project, plan);
  return plan.projects
    .filter((project) => (shown ? shown.has(project.id) : onProject[project.id] || needsPeople(project)))
    .map((project) => {
      const booked = rows.filter(({ bars }) => bars.some(isOn(project.id)));
      const ids = new Set(booked.map(({ id }) => id));
      return {
        project,
        loads: getDayLoads(
          { room: noRoom },
          (onProject[project.id] ?? []).filter((booking) => ids.has(getRowId(booking)))
        ),
        rows: booked.map((row) => {
          const own = row.bars.filter((bar) => bar.kind === "time_off" || isOn(project.id)(bar));
          const bars = placeInLanes(own) as TBar[];
          return Object.assign({}, row, {
            key: `${project.id}:${row.id}`,
            projectId: project.id,
            bars,
            lanes: countLanes(bars),
            shown: null,
          });
        }),
      };
    })
    .filter(
      ({ rows: booked, project }) => booked.length || view.project_ids.includes(project.id) || needsPeople(project)
    );
};

export const usePlanRows = (plan: TPlan | undefined, view: TPlanViewState): TPlanRows | undefined =>
  useMemo(() => plan && getPlanRows(plan, view), [plan, view]);

const hasSameBars = (one: readonly TBar[], other: readonly TBar[]) =>
  one.length === other.length &&
  one.every((bar, place) => {
    const twin = other[place];
    if (!twin || bar.key !== twin.key || bar.lane !== twin.lane || bar.last !== twin.last) return false;
    return bar.kind !== "booking" || (twin.kind === "booking" && bar.booking === twin.booking);
  });

/** The rows are made anew after every change. This finds the ones that would look the same. */
export const isSameRow = (one: TPlanRow, other: TPlanRow): boolean =>
  one === other ||
  (one.key === other.key &&
    one.person === other.person &&
    one.placeholder === other.placeholder &&
    hasSameBars(one.bars, other.bars) &&
    // By project, someone's hours also change with work on other projects
    one.loads.every((load, at) => load.booked === other.loads[at]?.booked && load.maybe === other.loads[at]?.maybe) &&
    [...(one.shown ?? [])].join() === [...(other.shown ?? [])].join() &&
    Boolean(one.shown) === Boolean(other.shown));

/** Days next to each other as one, such as the weeks of six months. */
export const sumWeeks = (loads: readonly TDayLoad[], daysInWeek: number): TDayLoad[] =>
  times(Math.ceil(loads.length / daysInWeek), (week) =>
    sumLoads(loads.slice(week * daysInWeek, (week + 1) * daysInWeek))
  );
