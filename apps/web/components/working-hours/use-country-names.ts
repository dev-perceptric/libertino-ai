/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

/** "DE" to "Germany", in the reader's language. */
export const useCountryNames = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (code: string) => new Intl.DisplayNames(getIntlLocale(currentLocale), { type: "region" }).of(code) ?? code,
    [currentLocale]
  );
};
