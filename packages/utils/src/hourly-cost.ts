/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const WEEKS_IN_YEAR = 52;
const TIMES_A_YEAR = { year: 1, month: 12 } as const;

export type TSalaryPer = keyof typeof TIMES_A_YEAR;

type TSalary = {
  pay: number;
  per: TSalaryPer;
  weeklyHours: number;
  /** How many the currency has after the point */
  digits: number;
};

/** What an hour of someone costs, from their salary. Nothing without a salary or hours. */
export const getHourlyCost = ({ pay, per, weeklyHours, digits }: TSalary): number | undefined => {
  const cost = (pay * TIMES_A_YEAR[per]) / (weeklyHours * WEEKS_IN_YEAR);
  return cost > 0 && Number.isFinite(cost) ? Number(cost.toFixed(digits)) : undefined;
};
