/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { TextButton } from "@makeplane/propel/components/text-button";
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { useWeekDates } from "./helper";

type Props = {
  week: TTimeWeek;
  isOpen: boolean;
  isSending: boolean;
  onClose: () => void;
  onOpenDay: (day: string) => void;
  onSend: () => void;
  /** The button that opened it can be gone by then, so the focus needs another place. */
  onClosed: () => void;
};

const FACT = "flex items-start gap-2 text-body-xs-regular text-primary";

/** Asks before a week is sent, with what someone may have forgotten. None of it stops them. */
export function SendWeekDialog(props: Props) {
  const { week, isOpen, isSending, onClose, onOpenDay, onSend, onClosed } = props;
  // refs
  const dayToOpen = useRef<string | undefined>(undefined);
  // hooks
  const { t } = useTranslation();
  const { formatRange, formatLong } = useWeekDates();
  const formatDuration = useDuration();
  // derived values
  const { short_days, timer_is_running, unfinished } = week.check;
  const hours = formatDuration(week.total_minutes);
  const hasFacts = short_days.length > 0 || timer_is_running || unfinished > 0;
  const icon = <WarningTriangleOutline className="mt-0.5 size-3.5 shrink-0 text-warning-primary" aria-hidden />;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      onOpenChangeComplete={(open) => {
        if (open) return;
        if (!dayToOpen.current) {
          onClosed();
          return;
        }
        document.querySelector<HTMLElement>(`[data-week-day="${dayToOpen.current}"] input`)?.focus();
        dayToOpen.current = undefined;
      }}
    >
      <DialogContent size="xs">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>
                {t("time_weeks.send.title", { dates: formatRange(week.first_day, week.last_day) })}
              </DialogTitle>
              <DialogDescription>
                {week.room_minutes === null
                  ? t("time_weeks.send.total", { hours })
                  : t("time_weeks.send.total_of", { hours, room: formatDuration(week.room_minutes) })}
              </DialogDescription>
            </DialogHeading>
          </DialogHeader>
          {hasFacts && (
            <DialogBody>
              <ul className="flex flex-col gap-2.5 pb-1">
                {short_days.length > 0 && (
                  <li className={FACT}>
                    {icon}
                    <span className="flex min-w-0 flex-col gap-1">
                      {t("time_weeks.send.short_days")}
                      <span className="flex flex-col items-start gap-1">
                        {short_days.map((day) => (
                          <TextButton
                            key={day}
                            size="md"
                            variant="primary"
                            label={formatLong(day)}
                            onClick={() => {
                              dayToOpen.current = day;
                              onOpenDay(day);
                            }}
                          />
                        ))}
                      </span>
                    </span>
                  </li>
                )}
                {timer_is_running && (
                  <li className={FACT}>
                    {icon}
                    {t("time_weeks.send.timer")}
                  </li>
                )}
                {unfinished > 0 && (
                  <li className={FACT}>
                    {icon}
                    {t("time_weeks.send.unfinished", { count: unfinished })}
                  </li>
                )}
              </ul>
            </DialogBody>
          )}
        </DialogMain>
        <DialogActions>
          <Button variant="secondary" size="md" stretch="auto" label={t("time_weeks.send.not_yet")} onClick={onClose} />
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("time_weeks.send.action")}
            loading={isSending}
            onClick={onSend}
          />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
