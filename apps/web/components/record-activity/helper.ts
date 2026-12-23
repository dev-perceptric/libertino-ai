/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TRecordActivity } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import { useDateText } from "@/hooks/use-date-text";

/** The rows of each change together, in the order they came. */
export const groupByEvent = (rows: readonly TRecordActivity[]): TRecordActivity[][] => [
  ...rows
    .reduce(
      (events, row) => events.set(row.event_id, [...(events.get(row.event_id) ?? []), row]),
      new Map<string, TRecordActivity[]>()
    )
    .values(),
];

/** Writes the value of a field for people: names, dates in their language, "on" and "off". */
export const useActivityValue = (): ((value: TActivityValue) => string) => {
  const { t, currentLocale } = useTranslation();
  const { text } = useDateText();
  return useMemo(() => {
    const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "unit" });
    const show = (value: TActivityValue): string => {
      if (value === null || value === "") return t("record_activity.nothing");
      if (typeof value === "boolean") return t(value ? "record_activity.on" : "record_activity.off");
      if (Array.isArray(value)) return value.length > 0 ? list.format(value.map(show)) : t("record_activity.nothing");
      if (typeof value === "object")
        return "name" in value ? value.name : `${text(value.starts_on)} – ${text(value.ends_on)}`;
      return String(text(value));
    };
    return show;
  }, [t, currentLocale, text]);
};
