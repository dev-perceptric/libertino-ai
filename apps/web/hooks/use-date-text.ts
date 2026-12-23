/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// components
import { useDates } from "@/components/project-overview/helper";

// A day as the server writes it: "2026-12-22" matches, "2026-12-22T10:00:00Z" and "INV-2026-0001" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&flags=gm&testString=2026-12-22%0A2026-12-22T10%3A00%3A00Z%0AINV-2026-0001
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Writes days in texts from the server in the reader's language. Everything else stays as it is. */
export const useDateText = () => {
  const { formatDate } = useDates();
  return useMemo(() => {
    const text = (value: unknown): unknown =>
      typeof value === "string" && DAY.test(value) ? formatDate(value) : value;
    return {
      text,
      params: (values: Record<string, unknown> | undefined): Record<string, unknown> =>
        Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, text(value)])),
    };
  }, [formatDate]);
};
