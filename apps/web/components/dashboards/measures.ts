/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TChartKind, TChartMeasure, TChartSplit, TModuleKey } from "@plane/types";

type TAbout = {
  group: "work" | "time" | "money";
  /** What the numbers are, so they can be written in the reader's language */
  unit: "count" | "minutes" | "money" | "percent";
  /** What it can be split by, next to one number for everything. The server refuses the rest. */
  splits: TChartSplit[];
  /** The parts of the app it can't be counted without */
  needs: TModuleKey[];
  /** Whose money access is enough. Without it, everyone in the team sees it. */
  access?: "all" | "some";
  /** It counts this month, unless the whole dashboard has a period */
  isDated?: boolean;
  /** Its numbers open the list they're made of */
  hasRecords?: boolean;
  /** Two of them can't be added up, such as a share or a price per hour */
  isDivided?: boolean;
  /** It can be less than nothing, so it's no part of a whole */
  canBeBelowZero?: boolean;
  /** One number would leave out what it's about */
  isAlwaysSplit?: boolean;
};

const PARTS: TChartSplit[] = ["client", "person", "project"];

/** What work costs, and what's left of what it earned. Never by person: that would be what someone costs. */
const RESULT = {
  group: "money",
  unit: "money",
  splits: ["client", "project", "budget", "month"],
  needs: ["budgets"],
  access: "all",
  isDated: true,
} satisfies TAbout;

/** Everything a chart can count, in the order people pick from. */
export const MEASURES: Record<TChartMeasure, TAbout> = {
  open: { group: "work", unit: "count", splits: [...PARTS, "status"], needs: [] },
  waiting: { group: "work", unit: "count", splits: PARTS, needs: ["clients"] },
  late: { group: "work", unit: "count", splits: PARTS, needs: [] },
  done: { group: "work", unit: "count", splits: [...PARTS, "week"], needs: [], isDated: true },
  open_deals: {
    group: "work",
    unit: "count",
    splits: ["client", "person"],
    needs: ["sales"],
    access: "some",
    hasRecords: true,
  },
  hours: { group: "time", unit: "minutes", splits: [...PARTS, "week"], needs: ["time"], isDated: true },
  busy: {
    group: "time",
    unit: "percent",
    isDivided: true,
    splits: ["person", "week"],
    needs: ["time"],
    isDated: true,
    hasRecords: true,
  },
  hours_left: {
    group: "time",
    unit: "minutes",
    splits: ["client", "project", "budget"],
    needs: ["budgets"],
    hasRecords: true,
  },
  attention: { group: "money", unit: "count", splits: ["budget"], needs: ["budgets"] },
  earned: {
    group: "money",
    unit: "money",
    splits: ["client", "project", "budget", "month"],
    needs: ["budgets"],
    access: "some",
    isDated: true,
    hasRecords: true,
  },
  cost: { ...RESULT, hasRecords: true },
  profit: { ...RESULT, hasRecords: true, canBeBelowZero: true },
  margin: { ...RESULT, unit: "percent", isDivided: true, canBeBelowZero: true },
  price_per_hour: { ...RESULT, isDivided: true },
  earned_and_cost: { ...RESULT, splits: ["month"], isAlwaysSplit: true, hasRecords: true },
  invoiced: {
    group: "money",
    unit: "money",
    splits: ["client", "month"],
    needs: ["billing"],
    access: "some",
    isDated: true,
    hasRecords: true,
  },
  to_invoice: {
    group: "money",
    unit: "money",
    splits: ["client"],
    needs: ["budgets", "billing"],
    access: "some",
    hasRecords: true,
  },
  unpaid: { group: "money", unit: "money", splits: ["client"], needs: ["billing"], access: "some", hasRecords: true },
  overdue: { group: "money", unit: "money", splits: ["client"], needs: ["billing"], access: "some", hasRecords: true },
  worth: {
    group: "money",
    unit: "money",
    splits: [...PARTS, "week"],
    needs: ["time"],
    access: "all",
    isDated: true,
  },
};

const ORDER = Object.keys(MEASURES) as TChartMeasure[];

export const GROUPS = (["work", "time", "money"] as const).map((key) => ({
  key,
  measures: ORDER.filter((measure) => MEASURES[measure].group === key),
}));

type TMoneyAccess = { seesAll: boolean; seesSome: boolean };

export const canSeeMeasure = (measure: TChartMeasure, { seesAll, seesSome }: TMoneyAccess): boolean => {
  const { access } = MEASURES[measure];
  if (!access) return true;
  return access === "all" ? seesAll : seesSome;
};

export const isMeasureOn = (measure: TChartMeasure, isOn: (key: TModuleKey) => boolean): boolean =>
  MEASURES[measure].needs.every(isOn);

export const isOverTime = (split: TChartSplit): boolean => split === "week" || split === "month";

/** What fits. The server refuses the rest. */
export const getKinds = (measure: TChartMeasure, split: TChartSplit): TChartKind[] => {
  if (!split) return ["number"];
  // The budgets themselves, each with why someone should look at it
  if (measure === "attention") return ["list"];
  if (measure === "earned_and_cost") return ["columns"];
  if (isOverTime(split)) return ["line", "bars"];
  // Shares of different people don't make a whole
  const { isDivided, canBeBelowZero } = MEASURES[measure];
  return isDivided || canBeBelowZero ? ["bars"] : ["bars", "donut"];
};
