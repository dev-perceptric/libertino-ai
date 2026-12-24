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

/** The matches number lines that are the same, so each of them counts once. */
export const toBankPayments = (lines: TBankLine[], matches: TBankMatches, picks: TBankPicks): TBankPayment[] =>
  matches.lines.flatMap(({ index, nth }) =>
    (picks[index] ?? []).map(({ invoice_id, amount }) => ({
      invoice_id,
      amount,
      date: lines[index].date,
      note: lines[index].text,
      line: { ...lines[index], nth },
    }))
  );
