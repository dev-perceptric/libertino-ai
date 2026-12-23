/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TStandIn } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { today } from "@/components/time-tracking/helper";

const TEXTS = {
  own: { now: "approvals.away.now", later: "approvals.away.later" },
  short: { now: "approvals.settings.stand_in_now", later: "approvals.settings.stand_in_later" },
} as const;

/** Who steps in and for how long, as a sentence for the reader or short for a list. */
export const useStandInText = (kind: keyof typeof TEXTS) => {
  const { t } = useTranslation();
  const { formatDate } = useDates();
  return useCallback(
    ({ name, first_day, last_day }: TStandIn) =>
      first_day <= today()
        ? t(TEXTS[kind].now, { name, date: formatDate(last_day) })
        : t(TEXTS[kind].later, { name, from: formatDate(first_day), until: formatDate(last_day) }),
    [kind, t, formatDate]
  );
};
