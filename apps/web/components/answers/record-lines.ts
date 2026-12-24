/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAnswerRecord } from "@plane/types";
// components
import { NOTHING, useDayText } from "@/components/reports/helper";

/** The first line of a record is what it is, and the second one the rest of it. */
export const useRecordLines = () => {
  const { t } = useTranslation();
  const getDayText = useDayText();
  return (record: Omit<TAnswerRecord, "value">): { name: string; rest: string } => {
    const { name, work_item: item, line, budget, project, client, person, source } = record;
    const main = [name, item, line, budget, project, client].find(Boolean) ?? NOTHING;
    const day = record.date ?? record.due ?? record.last;
    const parts = [
      day && getDayText(day),
      source && source !== "time" && t(`answers.records.source.${source}`),
      person,
      line,
      budget,
      project,
      client,
    ];
    return { name: main, rest: [...new Set(parts)].filter((part) => part && part !== main).join(" · ") };
  };
};
