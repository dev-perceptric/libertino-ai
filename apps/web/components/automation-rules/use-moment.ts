/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

/** A moment in the reader's own timezone and format, such as "22 Dec 2026, 14:05". */
export const useMoment = (): ((at: string) => string) => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { dateStyle: "medium", timeStyle: "short" });
    return (at: string) => format.format(new Date(at));
  }, [currentLocale]);
};
