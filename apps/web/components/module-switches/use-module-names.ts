/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TModuleKey } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

/** Modules by the names people know them by, as one text: "Billing and Sales". */
export const useModuleNames = () => {
  const { t, currentLocale } = useTranslation();
  return useCallback(
    (keys: readonly TModuleKey[]) =>
      new Intl.ListFormat(getIntlLocale(currentLocale)).format(keys.map((key) => t(`module_switches.names.${key}`))),
    [t, currentLocale]
  );
};
