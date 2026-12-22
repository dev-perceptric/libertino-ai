/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { PauseOutline, PlayOutline, StopOutline, TimeTrackingOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// hooks
import { useTimer, useTimerSeconds } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { formatClock, showTimeError } from "./helper";
import { StopTimerDialog } from "./stop-timer-dialog";

const timeTrackingService = new TimeTrackingService();

function TimerClock(props: { timer: Parameters<typeof useTimerSeconds>[0] }) {
  const seconds = useTimerSeconds(props.timer);
  return <span className="text-body-xs-semibold text-primary tabular-nums">{formatClock(seconds)}</span>;
}

/** The running timer in the top bar, so it's never forgotten. Nothing shows without one. */
export const TimerPill = observer(function TimerPill(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isStopOpen, setIsStopOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { timer, setTimer, reloadTimer } = useTimer(workspaceSlug);
  const { t } = useTranslation();

  const toggle = async () => {
    if (!timer) return;
    setIsSaving(true);
    try {
      await setTimer(await timeTrackingService.setTimerRunning(workspaceSlug, !timer.is_running));
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      void reloadTimer();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {timer && (
        // A phone's top bar has no room left, so there it floats at the bottom
        <div className="flex h-7 shrink-0 items-center rounded-md border border-subtle bg-layer-1 pr-0.5 pl-2 max-md:fixed max-md:right-4 max-md:bottom-4 max-md:h-10 max-md:pr-1.5 max-md:pl-3 max-md:shadow-raised-200">
          <Tooltip label={`${timer.key} ${timer.name}`} side="bottom">
            <Link
              href={`/${workspaceSlug}/browse/${timer.key}/`}
              className="flex items-center gap-1.5 rounded-sm text-body-xs-regular text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
              aria-label={t("time.timer.open", { name: `${timer.key} ${timer.name}` })}
            >
              <TimeTrackingOutline
                className={cn("size-3.5 shrink-0", timer.is_running ? "text-success-primary" : "text-tertiary")}
              />
              <span>{timer.key}</span>
              <TimerClock timer={timer} />
            </Link>
          </Tooltip>
          <span className="ml-1 flex items-center">
            <Tooltip label={t(timer.is_running ? "time.timer.pause" : "time.timer.resume")} side="bottom">
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t(timer.is_running ? "time.timer.pause" : "time.timer.resume")}
                icon={<Icon icon={timer.is_running ? PauseOutline : PlayOutline} />}
                disabled={isSaving}
                onClick={() => void toggle()}
              />
            </Tooltip>
            <Tooltip label={t("time.timer.stop")} side="bottom">
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("time.timer.stop")}
                icon={<Icon icon={StopOutline} />}
                onClick={() => setIsStopOpen(true)}
              />
            </Tooltip>
          </span>
        </div>
      )}
      <StopTimerDialog
        workspaceSlug={workspaceSlug}
        timer={timer}
        isOpen={isStopOpen}
        onClose={() => setIsStopOpen(false)}
      />
    </>
  );
});
