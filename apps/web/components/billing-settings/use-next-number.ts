/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// components
import { getNumberExample } from "@/components/number-series/helper";
// hooks
import { useNumberSeries } from "@/hooks/use-number-series";

/** The number the next invoice gets. Only admins can see it before it's used. */
export const useNextNumber = (workspaceSlug: string, isAdmin: boolean) => {
  const { data: allSeries, mutate, year } = useNumberSeries(workspaceSlug, isAdmin);
  const series = allSeries?.find((row) => row.series === "invoice");
  return {
    series,
    year,
    reload: mutate,
    example: series ? getNumberExample(series, String(series.next_number), year) : "",
  };
};
