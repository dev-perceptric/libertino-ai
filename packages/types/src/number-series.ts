/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type TNumberSeriesKey = "invoice" | "credit_note" | "proposal" | "expense" | "budget";

export type TNumberSeriesValues = {
  /** Letters and digits, such as INV. */
  prefix: string;
  next_number: number;
  has_year: boolean;
  /** Only with the year in the number, or two documents could share one. */
  restarts_yearly: boolean;
};

export type TNumberSeries = TNumberSeriesValues & { id: string; series: TNumberSeriesKey };
