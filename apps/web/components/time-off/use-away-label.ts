/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffAway } from "@plane/types";
// local imports
import { useKindName } from "./helper";

/** What someone's days say in a list: "Away", the kind for who may know it, or the place they work from. */
export const useAwayLabel = () => {
  const { t } = useTranslation();
  const getName = useKindName();

  return useCallback(
    ({ kind, where }: TTimeOffAway) => {
      if (kind) return getName(kind);
      return where ? getName(where) : t("time_off.team.away");
    },
    [getName, t]
  );
};
