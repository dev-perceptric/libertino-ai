/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TTimeEntry, TTimeReportParams } from "@plane/types";
// helpers
import type { TCsvColumn } from "@/helpers/csv.helper";
import { downloadCsv } from "@/helpers/csv.helper";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";

const timeTrackingService = new TimeTrackingService();

const PAGE = 1000;

/** Every entry of the period as a CSV file, one row each. */
export const exportTime = async (
  workspaceSlug: string,
  params: TTimeReportParams & { client?: string },
  columns: TCsvColumn<TTimeEntry>[]
) => {
  const entries: TTimeEntry[] = [];
  let total = 0;
  do {
    // Each page starts where the last one ended
    // eslint-disable-next-line no-await-in-loop
    const page = await timeTrackingService.entries(workspaceSlug, { ...params, limit: PAGE, offset: entries.length });
    if (page.entries.length === 0) break;
    entries.push(...page.entries);
    total = page.total;
  } while (entries.length < total);

  downloadCsv(`${workspaceSlug}-time-${params.start}-${params.end}`, columns, entries);
};
