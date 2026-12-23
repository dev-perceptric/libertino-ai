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
import { useTranslation } from "@plane/i18n";
// hooks
import { getTimerSeconds, useTimer } from "@/hooks/use-time-tracking";
// local imports
import { getTimerName, toMinutes, useDuration } from "./helper";
import { StopTimerDialog } from "./stop-timer-dialog";
import { useStartTimer } from "./use-start-timer";

/** Starts the timer on a work item, or stops it there. A timer on other work is saved first. Hidden while Time is off. */
export function TimerButton(props: { workspaceSlug: string; projectId: string; issueId: string }) {
  const { workspaceSlug, projectId, issueId } = props;
  // states
  const [open, setOpen] = useState<"stop" | "switch" | undefined>();
  // hooks
  const { canTrack, timer } = useTimer(workspaceSlug);
  const { start, isStarting } = useStartTimer(workspaceSlug);
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const isTimerHere = timer?.issue_id === issueId;
  const duration = formatDuration(timer ? toMinutes(getTimerSeconds(timer)) : 0);
  const close = () => setOpen(undefined);

  const handleStart = async (saveCurrent = false) => {
    await start({ project_id: projectId, issue_id: issueId }, saveCurrent);
    close();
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
          onClick={() => (timer ? setOpen("switch") : void handleStart())}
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
        content={
          timer?.project_id
            ? t("time.timer.switch_description", { duration, current: getTimerName(timer) })
            : t("time_weeks.timer.switch_to_finish", { duration })
        }
        primaryButtonText={{ loading: t("time.timer.switch_action"), default: t("time.timer.switch_action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isStarting}
        handleClose={close}
        handleSubmit={() => handleStart(true)}
      />
    </>
  );
}
