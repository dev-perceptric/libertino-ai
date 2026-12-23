/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { PlayOutline, StopOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// hooks
import { getTimerSeconds, useReloadTime, useTimer } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { showTimeError, today, toMinutes, useDuration } from "./helper";
import { StopTimerDialog } from "./stop-timer-dialog";

const timeTrackingService = new TimeTrackingService();

/** Starts the timer on a work item, or stops it there. A timer on other work is saved first. Hidden while Time is off. */
export function TimerButton(props: { workspaceSlug: string; projectId: string; issueId: string }) {
  const { workspaceSlug, projectId, issueId } = props;
  // states
  const [open, setOpen] = useState<"stop" | "switch" | undefined>();
  const [isStarting, setIsStarting] = useState(false);
  // hooks
  const { canTrack, timer, setTimer, reloadTimer } = useTimer(workspaceSlug);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const isTimerHere = timer?.issue_id === issueId;
  const close = () => setOpen(undefined);

  const start = async (saveCurrent = false) => {
    setIsStarting(true);
    try {
      const started = await timeTrackingService.startTimer(workspaceSlug, {
        project_id: projectId,
        issue_id: issueId,
        save_current: saveCurrent,
        date: today(),
      });
      await setTimer(started.timer);
      if (started.full_line) {
        const { name: line, minutes } = started.full_line;
        const values = {
          line,
          left: formatDuration(minutes),
          rest: formatDuration(started.saved_without_line_minutes ?? 0),
        };
        setToast({
          type: "info",
          title: t("budget_limits.split.title"),
          message: t(minutes > 0 ? "budget_limits.split.description" : "budget_limits.split.description_all", values),
        });
      }
      if (saveCurrent) void reloadTime();
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      // Another tab may have started one
      void reloadTimer();
    } finally {
      setIsStarting(false);
      close();
    }
  };

  if (!canTrack) return null;

  return (
    <>
      {isTimerHere ? (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={StopOutline} />}
          label={t("time.timer.stop")}
          onClick={() => setOpen("stop")}
        />
      ) : (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={PlayOutline} />}
          label={t("time.timer.start")}
          loading={isStarting && !timer}
          onClick={() => (timer ? setOpen("switch") : void start())}
        />
      )}
      <StopTimerDialog
        workspaceSlug={workspaceSlug}
        timer={isTimerHere ? timer : null}
        isOpen={open === "stop"}
        onClose={close}
      />
      <ConfirmDialog
        isOpen={open === "switch"}
        variant="primary"
        title={t("time.timer.switch")}
        content={t("time.timer.switch_description", {
          duration: formatDuration(timer ? toMinutes(getTimerSeconds(timer)) : 0),
          current: timer ? `${timer.key} ${timer.name}` : "",
        })}
        primaryButtonText={{ loading: t("time.timer.switch_action"), default: t("time.timer.switch_action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isStarting}
        handleClose={close}
        handleSubmit={() => start(true)}
      />
    </>
  );
}
