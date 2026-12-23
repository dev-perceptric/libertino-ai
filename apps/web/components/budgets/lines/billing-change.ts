/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBilling, TBudgetLine, TBudgetLinePayload, TPriceUnit } from "@plane/types";
// helpers
import { getDigits } from "@/helpers/currency.helper";

export const BILLINGS: TBilling[] = ["hours", "fixed", "cost", "not_billed"];

/** What each way of billing can be counted in. */
export const UNITS: Record<TBilling, TPriceUnit[]> = {
  hours: ["hour", "day"],
  fixed: ["piece", "hour", "day"],
  cost: ["piece"],
  not_billed: ["hour", "day"],
};

/** Bill a line another way, and keep the hours and the total where that makes sense. */
export const changeBilling = (
  line: TBudgetLine,
  billing: TBilling,
  currency: string
): Partial<TBudgetLinePayload> => {
  const change: Partial<TBudgetLinePayload> = { billing };
  if (UNITS[billing].includes(line.unit)) {
    if (billing !== "fixed") return change;
    // A fixed price doesn't follow the client's rate, so it gets the one the line had until now
    const price = line.price ?? line.client_price;
    // "As many hours as it takes" isn't a price for a project
    return { ...change, ...(price && { price }), ...(line.quantity === null && { unit: "piece", quantity: "1" }) };
  }
  const total = line.total ?? null;
  // A fixed price or a cost becomes one amount
  if (UNITS[billing][0] === "piece") return { ...change, unit: "piece", quantity: "1", price: total, discount: "0" };
  const hours = line.planned_minutes ? line.planned_minutes / 60 : null;
  return {
    ...change,
    unit: "hour",
    quantity: hours ? hours.toFixed(2) : null,
    price: hours && total ? (Number(total) / hours).toFixed(getDigits(currency)) : null,
    discount: "0",
  };
};
