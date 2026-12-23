/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// services
import { NumberSeriesService } from "@/services/number-series.service";

const numberSeriesService = new NumberSeriesService();

/** How documents are numbered. Only admins load it. */
export const useNumberSeries = (workspaceSlug: string, canView: boolean) => {
  const year = new Date().getFullYear();
  const series = useSWR(
    canView ? `NUMBER_SERIES_${workspaceSlug}_${year}` : null,
    () => numberSeriesService.list(workspaceSlug, year),
    // Coming back to the tab must not replace what's being typed
    { revalidateOnFocus: false }
  );
  return { ...series, year };
};
