/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { download, generateCsv, mkConfig } from "export-to-csv";
import { groupBy, sum } from "lodash-es";
// plane imports
import type { TBooking, TPlan } from "@plane/types";
import { addDays } from "@plane/utils";
// components
import { plainText } from "@/components/time-tracking/export-time";
// local imports
import { getRowId, MINUTES_IN_HOUR } from "./helper";
import type { TPlanRows } from "./use-plan-rows";

type TTexts = {
  /** What the file is called. */
  file: string;
  columns: Record<"person" | "project" | "first_day" | "last_day" | "hours" | "is_firm" | "note", string>;
  busy: string;
  firm: string;
  maybe: string;
  privateProject: string;
};

const toHours = (minutes: number) => Number((minutes / MINUTES_IN_HOUR).toFixed(2));

/**
 * The bookings on screen as a CSV file, one line each. Work on projects the reader can't see is one line per person,
 * without saying more.
 */
export const exportPlan = (plan: TPlan, rows: TPlanRows, texts: TTexts): void => {
  const lastDay = addDays(plan.first, plan.days - 1);
  const names = new Map(plan.projects.map(({ id, name }) => [id, name]));
  const bookingsOf = groupBy(plan.bookings, getRowId);

  const lines = rows.rows.flatMap(({ id, name, shown, person, placeholder }) => {
    const toLine = (booking: TBooking) => ({
      person: plainText(name),
      project: plainText(names.get(booking.project_id) ?? texts.privateProject),
      first_day: booking.first_day,
      last_day: booking.last_day,
      hours: toHours(booking.all_minutes),
      is_firm: booking.is_firm ? texts.firm : texts.maybe,
      note: plainText(booking.note),
    });
    const { busy = [], busy_maybe: busyMaybe = [] } = person ?? placeholder ?? {};
    const hidden = [
      { minutes: sum(busy), is_firm: texts.firm },
      { minutes: sum(busyMaybe), is_firm: texts.maybe },
    ];
    return [
      ...(bookingsOf[id] ?? []).filter((booking) => !shown || shown.has(booking.project_id)).map(toLine),
      ...hidden
        .filter(({ minutes }) => minutes && !shown)
        .map(({ minutes, is_firm }) => ({
          person: plainText(name),
          project: texts.busy,
          first_day: plan.first,
          last_day: lastDay,
          hours: toHours(minutes),
          is_firm,
          note: "",
        })),
    ];
  });

  const config = mkConfig({
    filename: `${texts.file}-${plan.first}-${lastDay}`,
    columnHeaders: Object.entries(texts.columns).map(([key, displayLabel]) => ({ key, displayLabel })),
  });
  download(config)(generateCsv(config)(lines));
};
