/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { v4 as uuidv4 } from "uuid";
// plane imports
import type { TPaymentPlan, TPlanPart, TPlanPartPayload, TPlanPartWhen } from "@plane/types";

export const MOST_PARTS = 24;

/** A part as someone types it. */
export type TDraftPart = {
  key: string;
  /** Empty until it's saved */
  id?: string;
  text: string;
  value: string;
  isPercent: boolean;
  when: TPlanPartWhen;
  on: string | null;
  milestoneId: string | null;
  /** On an invoice already, so nothing about it changes */
  locked?: TPlanPart;
};

export const newPart = (part: Partial<TDraftPart> = {}): TDraftPart => ({
  key: uuidv4(),
  text: "",
  value: "",
  isPercent: true,
  when: "click",
  on: null,
  milestoneId: null,
  ...part,
});

export const isBilled = ({ state }: Pick<TPlanPart, "state">): boolean =>
  state === "drafted" || state === "sent" || state === "paid";

/** The parts of a plan, ready to type in. `edit` writes a number the way the reader does. */
export const toDraftParts = ({ parts }: TPaymentPlan, edit: (value: string) => string): TDraftPart[] =>
  parts.map((part) =>
    newPart({
      ...(part.id && { id: part.id }),
      text: part.text,
      value: edit(part.share ?? part.amount),
      isPercent: part.share !== null,
      when: part.when,
      on: part.on,
      milestoneId: part.milestone?.id ?? null,
      ...(isBilled(part) && { locked: part }),
    })
  );

/** How the server takes them. Without a usable number there's nothing for a part, so it gives back `undefined`. */
export const toPayload = (
  parts: TDraftPart[],
  read: (typed: string) => string | undefined
): TPlanPartPayload[] | undefined => {
  const rows = parts.flatMap(({ id, text, value, isPercent, when, on, milestoneId, locked }) => {
    // Percentages of one that was billed can be off by the rounding, and its amount never is
    const number = locked ? locked.amount : read(value);
    if (!Number(number) || number === undefined) return [];
    return [
      {
        ...(id && { id }),
        text: text.trim(),
        when,
        on: when === "date" ? on : null,
        milestone_id: when === "milestone" ? milestoneId : null,
        ...(isPercent && !locked ? { share: number } : { amount: number }),
      },
    ];
  });
  return rows.length === parts.length ? rows : undefined;
};
