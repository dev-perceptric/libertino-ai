/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TInvoiceChoice, TInvoiceChoiceBudget, TInvoiceGroup, TInvoicePick } from "@plane/types";

type TMonthPart = "fee" | "extra";

/** What someone ticked for one budget. */
export type TBudgetPick = {
  hasHours: boolean;
  hasPart: boolean;
  hasRest: boolean;
  hasExpenses: boolean;
  /** Such as "2026-11-01_fee" */
  months: string[];
  /** The ids of parts of a payment plan */
  planParts: string[];
  /** How much of the fixed price, as it's typed */
  part: string;
  isPercent: boolean;
};

export const getMonthKey = (month: string, part: TMonthPart): string => `${month}_${part}`;

/** The parts of a month that have something to bill. */
export const getMonthParts = (choice: Extract<TInvoiceChoice, { key: "month" }>): TMonthPart[] => [
  ...(Number(choice.fee) ? (["fee"] as const) : []),
  ...(choice.extra_minutes ? (["extra"] as const) : []),
];

/** Starts with what people usually bill. */
export const getFirstPick = (budget: TInvoiceChoiceBudget): TBudgetPick => {
  const suggested = budget.choices.filter(({ is_suggested }) => is_suggested);
  const hasKey = (key: TInvoiceChoice["key"]) => suggested.some((choice) => choice.key === key);
  return {
    hasHours: hasKey("hours"),
    hasPart: false,
    hasRest: hasKey("rest"),
    hasExpenses: hasKey("expenses"),
    months: suggested.flatMap((choice) =>
      choice.key === "month" ? getMonthParts(choice).map((part) => getMonthKey(choice.month, part)) : []
    ),
    planParts: suggested.flatMap((choice) => (choice.key === "plan_part" ? [choice.part_id] : [])),
    part: "",
    isPercent: true,
  };
};

export const hasPick = ({ hasHours, hasPart, hasRest, hasExpenses, months, planParts }: TBudgetPick): boolean =>
  hasHours || hasPart || hasRest || hasExpenses || months.length > 0 || planParts.length > 0;

/** Something with hours is ticked, so there's a choice in how they look. */
export const hasHoursIn = (budget: TInvoiceChoiceBudget, pick: TBudgetPick): boolean =>
  budget.choices.some((choice) => {
    if (choice.key === "hours") return pick.hasHours && choice.minutes > 0;
    if (choice.key === "rest") return pick.hasRest && choice.minutes > 0;
    return choice.key === "month" && pick.months.includes(getMonthKey(choice.month, "extra"));
  });

/** What's ticked, in the way the server takes it. */
export const toInvoicePick = (
  budget: TInvoiceChoiceBudget,
  pick: TBudgetPick,
  until: string,
  /** How much of the fixed price, read as a number */
  part: string | undefined,
  groupBy?: TInvoiceGroup
): TInvoicePick => ({
  budget_id: budget.id,
  ...(groupBy && { group_by: groupBy }),
  choices: pick.hasRest
    ? [{ key: "rest", until }]
    : [
        ...(pick.hasHours ? [{ key: "hours" as const, until }] : []),
        ...(pick.hasPart ? [{ key: "part" as const, ...(pick.isPercent ? { percent: part } : { amount: part }) }] : []),
        ...budget.choices.flatMap((choice): TInvoicePick["choices"] => {
          if (choice.key === "plan_part" && pick.planParts.includes(choice.part_id))
            return [{ key: "plan_part", part_id: choice.part_id }];
          if (choice.key !== "month") return [];
          const parts = getMonthParts(choice).filter((name) => pick.months.includes(getMonthKey(choice.month, name)));
          return parts.length ? [{ key: "month", month: choice.month, parts, until }] : [];
        }),
        ...(pick.hasExpenses ? [{ key: "expenses" as const, until }] : []),
      ],
});
