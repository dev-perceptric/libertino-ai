/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { PauseOutline, PlayOutline, StopOutline, TimeTrackingOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useTimer, useTimerSeconds } from "@/hooks/use-time-tracking";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { formatClock, getTimerName, showTimeError } from "./helper";
import { StopTimerDialog } from "./stop-timer-dialog";
import { TimerWorkDialog } from "./timer-work-dialog";
import { useStartTimer } from "./use-start-timer";

const timeTrackingService = new TimeTrackingService();

const NAME =
  "flex min-w-0 items-center gap-1.5 rounded-sm text-body-xs-regular text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong";
/** A link with this in it asks what to do with the timer that's running. */
const STOP_PARAM = "stop";

function TimerClock(props: { timer: Parameters<typeof useTimerSeconds>[0] }) {
  const seconds = useTimerSeconds(props.timer);
  return <span className="text-body-xs-semibold text-primary tabular-nums">{formatClock(seconds)}</span>;
}

/** The timer in the top bar: a button to start one, and then the time, so it's never forgotten. */
export const TimerPill = observer(function TimerPill(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [open, setOpen] = useState<"stop" | "work" | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // refs
  const startRef = useRef<HTMLButtonElement>(null);
  // router
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // hooks
  const { canTrack, isLoaded, timer, setTimer, reloadTimer } = useTimer(workspaceSlug);
  const { start, isStarting } = useStartTimer(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const isAskedToStop = searchParams.has(STOP_PARAM);
  const name = timer ? getTimerName(timer) : "";

  const close = () => {
    setOpen(undefined);
    if (!isAskedToStop) return;
    const rest = new URLSearchParams(searchParams);
    rest.delete(STOP_PARAM);
    router.replace(rest.size ? `${pathname}?${rest}` : pathname);
  };

  const toggle = async () => {
    if (!timer) return;
    setIsSaving(true);
    try {
      await setTimer(await timeTrackingService.updateTimer(workspaceSlug, { is_running: !timer.is_running }));
    } catch (error) {
      showTimeError(t("time.timer.failed"), error, t("client_portal.common.try_again"));
      void reloadTimer();
    } finally {
      setIsSaving(false);
    }
  };

  const icon = timer && (
    <TimeTrackingOutline
      className={cn("size-3.5 shrink-0", timer.is_running ? "text-success-primary" : "text-tertiary")}
    />
  );

  return (
    <>
      {canTrack && isLoaded && !timer && (
        <Tooltip label={t("time.timer.start")} side="bottom">
          <IconButton
            ref={startRef}
            variant="ghost"
            size="md"
            aria-label={t("time.timer.start")}
            icon={<Icon icon={PlayOutline} />}
            disabled={isStarting}
            onClick={() => void start({})}
          />
        </Tooltip>
      )}
      {timer && (
        // A phone's top bar has no room left, so there it floats at the bottom
        <div className="flex h-7 shrink-0 items-center rounded-md border border-subtle bg-layer-1 pr-0.5 pl-2 max-md:fixed max-md:right-4 max-md:bottom-4 max-md:h-10 max-md:max-w-[calc(100vw-2rem)] max-md:pr-1.5 max-md:pl-3 max-md:shadow-raised-200">
          {timer.key ? (
            <Tooltip label={name} side="bottom">
              <Link
                href={`/${workspaceSlug}/browse/${timer.key}/`}
                className={NAME}
                aria-label={t("time.timer.open", { name })}
              >
                {icon}
                <span>{timer.key}</span>
                <TimerClock timer={timer} />
              </Link>
            </Tooltip>
          ) : (
            <Tooltip label={name || t("time_weeks.timer.say_what")} side="bottom">
              <button type="button" className={cn(NAME, "cursor-pointer")} onClick={() => setOpen("work")}>
                {icon}
                <span className="max-w-48 truncate">{name || t("time_weeks.timer.what")}</span>
                <TimerClock timer={timer} />
              </button>
            </Tooltip>
          )}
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
                onClick={() => setOpen("stop")}
              />
            </Tooltip>
          </span>
        </div>
      )}
      <StopTimerDialog
        workspaceSlug={workspaceSlug}
        timer={timer}
        isOpen={open === "stop" || (open === undefined && isAskedToStop)}
        // The button that opened it goes away with the timer
        onClosed={() => startRef.current?.focus()}
        onClose={close}
      />
      <TimerWorkDialog workspaceSlug={workspaceSlug} timer={timer} isOpen={open === "work"} onClose={close} />
    </>
  );
});
