/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { useParams } from "next/navigation";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffAway } from "@plane/types";
// hooks
import { useAwayToday } from "@/hooks/use-time-off";
// local imports
import { useDays } from "./helper";

/** "Away, back Jan 11", or "Away today" when nobody knows until when. */
export const useAwayText = () => {
  const { t } = useTranslation();
  const { formatDay } = useDays();
  return useCallback(
    ({ back_on }: TTimeOffAway) =>
      back_on ? t("time_off.away.back", { day: formatDay(back_on) }) : t("time_off.away.today"),
    [formatDay, t]
  );
};

/** What to say next to someone's name, wherever people pick a person. Nothing for who's there. */
export const useAwayHint = (): ((userId: string) => string | undefined) => {
  const { workspaceSlug } = useParams();
  const away = useAwayToday(workspaceSlug?.toString());
  const getText = useAwayText();
  return useCallback(
    (userId: string) => {
      const row = away.get(userId);
      return row ? getText(row) : undefined;
    },
    [away, getText]
  );
};
