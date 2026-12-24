/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TBankLine, TBankMatches, TBankPayment } from "@plane/types";

type TPick = { invoice_id: string; number: string; amount: string };

/** What someone picked for each line, by its position. A line without picks is left out. */
export type TBankPicks = Record<number, TPick[]>;

/** Only lines with the number of an invoice on them are picked from the start. */
export const getFirstPicks = ({ lines }: TBankMatches): TBankPicks =>
  Object.fromEntries(lines.map(({ index, matches }) => [index, matches.filter(({ why }) => why === "number")]));

export const toBankPayments = (lines: TBankLine[], picks: TBankPicks): TBankPayment[] =>
  lines.flatMap((line, index) =>
    (picks[index] ?? []).map(({ invoice_id, amount }) => ({
      invoice_id,
      amount,
      date: line.date,
      note: line.text,
      line,
    }))
  );
