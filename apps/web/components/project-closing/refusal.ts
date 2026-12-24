/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TDeleteRefusal } from "@plane/types";

/** What we have a translated reason for. */
const KNOWN: ReadonlySet<string> = new Set(["hours", "timers", "budgets", "deals", "invoices"]);

type TRefused = "delete" | "archive_client";

export const getKnownReason = (refusal: TDeleteRefusal): string | undefined =>
  refusal.blocked_by?.find((key) => KNOWN.has(key));

/** Why a project or client can't be deleted. The server's own words are only there for reasons that are new. */
export const getRefusalText = (
  t: (key: string) => string,
  refused: TRefused,
  refusal: TDeleteRefusal,
  isArchived: boolean
): string => {
  const reason = getKnownReason(refusal);
  if (!reason) return refusal.error ?? "";
  return t(`project_closing.${refused}.refused_${reason}${isArchived ? "_archived" : ""}`);
};
