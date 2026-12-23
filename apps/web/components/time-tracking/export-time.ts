/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";
// plane imports
import type { TTimeEntry, TTimeReportParams } from "@plane/types";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";

const timeTrackingService = new TimeTrackingService();

const PAGE = 1000;

/** Spreadsheet apps run text that starts like a formula, and anyone on the team can write a note. */
export const plainText = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

type TColumn = { label: string; value: (entry: TTimeEntry) => string | number };

/** Every entry of the period as a CSV file, one row each. */
export const exportTime = async (
  workspaceSlug: string,
  params: TTimeReportParams & { client?: string },
  columns: TColumn[]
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

  const config = mkConfig({
    filename: `${workspaceSlug}-time-${params.start}-${params.end}`,
    columnHeaders: columns.map(({ label }, index) => ({ key: String(index), displayLabel: label })),
  });
  const rows = entries.map((entry) =>
    Object.fromEntries(
      columns.map(({ value }, index) => {
        const cell = value(entry);
        return [String(index), typeof cell === "string" ? plainText(cell) : cell];
      })
    )
  );
  download(config)(generateCsv(config)(rows));
};
