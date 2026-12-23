/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReadHours } from "@plane/utils";
import { readHours } from "@plane/utils";

const toList = (text: string) =>
  text
    .split(",")
    .map((unit) => unit.trim())
    .filter(Boolean);

/** Reads hours with the reader's own words for them: "1h 30", and also "1 ч 30 мин" in Russian. */
export const useReadHours = (): ((typed: string) => TReadHours) => {
  const { t } = useTranslation();
  const hour = t("time_weeks.hours.hour_words");
  const minute = t("time_weeks.hours.minute_words");
  const units = useMemo(() => ({ hour: toList(hour), minute: toList(minute) }), [hour, minute]);
  return useCallback((typed: string) => readHours(typed, units), [units]);
};
