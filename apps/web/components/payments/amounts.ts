/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// helpers
import { getDigits } from "@/helpers/currency.helper";

/** What's between two amounts, for a hint while someone types. What counts is what the server works out. */
export const getDifference = (amount: string, other: string, currency: string): string =>
  (Number(amount) - Number(other)).toFixed(getDigits(currency));
