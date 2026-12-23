/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimerWork } from "@plane/types";
// hooks
import { useReloadTime, useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { showTimeError, today } from "./helper";

const timeTrackingService = new TimeTrackingService();

/** Starts a timer, on some work or on nothing yet. `saveCurrent` saves the one that's going first. */
export const useStartTimer = (workspaceSlug: string) => {
  // states
  const [isStarting, setIsStarting] = useState(false);
  // hooks
  const { setTimer, reloadTimer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();

  const start = async (work: TTimerWork, saveCurrent = false) => {
    setIsStarting(true);
    try {
      const started = await timeTrackingService.startTimer(workspaceSlug, {
        ...work,
        save_current: saveCurrent,
        date: today(),
      });
      await setTimer(started.timer);
      if (started.is_to_finish)
        setToast({
          type: "info",
          title: t("time_weeks.to_finish.kept"),
          message: t("time_weeks.to_finish.kept_message"),
        });
      if (saveCurrent) void reloadTime();
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      // Another tab may have started one
      void reloadTimer();
    } finally {
      setIsStarting(false);
    }
  };

  return { start, isStarting };
};
