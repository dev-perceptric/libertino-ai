/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TTimer } from "@plane/types";
import type { TForgottenTimer } from "@plane/utils";
import { readStoppedAt } from "@plane/utils";
// components
import { useDates } from "@/components/project-overview/helper";
// local imports
import { dayOf, MAX_MINUTES, today, useClock, useDuration } from "./helper";

/** From here on, someone probably forgot to stop their timer. */
const FORGOTTEN_SECONDS = 10 * 60 * 60;
/** The part of a timer that's needed to find out when it really stopped. Nothing when it ran for a normal day. */
export const getForgottenTimer = (timer: TTimer, seconds: number): TForgottenTimer | undefined =>
  timer.is_running && timer.running_since && seconds >= FORGOTTEN_SECONDS
    ? { secondsBefore: timer.seconds_before, runningSince: timer.running_since }
    : undefined;

/** "When did you stop?" for a timer that ran for ten hours or longer. The hours follow from the answer. */
export function StoppedAtField(props: { timer: TForgottenTimer; onChange: (minutes: number | null) => void }) {
  const { timer, onChange } = props;
  // states
  const [time, setTime] = useState("");
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const formatClockTime = useClock();
  const formatDuration = useDuration();
  // derived values
  const found = time ? readStoppedAt(timer, time) : undefined;
  const startedOn = dayOf(timer.runningSince);
  const started = formatClockTime(timer.runningSince);
  const stoppedOn = found && dayOf(found.stoppedAt.toISOString());
  const isTooLong = found !== undefined && found.minutes > MAX_MINUTES;
  const error = isTooLong ? t("time_weeks.stopped.too_long") : t("time_weeks.stopped.to_come");

  return (
    <InputField
      size="lg"
      orientation="vertical"
      type="time"
      name="stopped_at"
      // eslint-disable-next-line jsx-a11y/no-autofocus
      autoFocus
      label={t("time_weeks.stopped.label")}
      description={
        startedOn === today()
          ? t("time_weeks.stopped.started_today", { time: started })
          : t("time_weeks.stopped.started", { date: formatDate(startedOn), time: started })
      }
      hint={
        found && stoppedOn && stoppedOn !== startedOn
          ? t("time_weeks.stopped.on_day", { date: formatDate(stoppedOn), hours: formatDuration(found.minutes) })
          : undefined
      }
      error={time && (!found || isTooLong) ? error : undefined}
      value={time}
      onChange={(event) => {
        setTime(event.target.value);
        const next = event.target.value ? readStoppedAt(timer, event.target.value) : undefined;
        onChange(next && next.minutes <= MAX_MINUTES ? next.minutes : null);
      }}
    />
  );
}
