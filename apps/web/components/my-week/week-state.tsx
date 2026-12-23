/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ApproverOutline, ClockOutline, ReplyOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek, TTimeWeekState } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { dayOf, useClock } from "@/components/time-tracking/helper";
// local imports
import { useAnyOf, useWeekDates } from "./helper";

type TShownState = Exclude<TTimeWeekState, "open">;

const LOOKS = {
  sent: { Icon: ClockOutline, box: "border-subtle bg-layer-1", icon: "text-tertiary" },
  sent_back: { Icon: ReplyOutline, box: "border-warning-strong bg-warning-subtle", icon: "text-warning-primary" },
  approved: { Icon: ApproverOutline, box: "border-success-strong bg-success-subtle", icon: "text-success-primary" },
} as const satisfies Record<TShownState, unknown>;

type Props = {
  week: TTimeWeek;
  isOwn: boolean;
  sentBack: number;
  isBusy: boolean;
  onTakeBack: () => void;
  onShowSentBack: () => void;
};

/** How far a week is, and what someone can do about it. Nothing while it's open, or from before weeks were approved. */
export function WeekState(props: Props) {
  const { week, isOwn, sentBack, isBusy, onTakeBack, onShowSentBack } = props;
  // hooks
  const { t } = useTranslation();
  const { formatLong } = useWeekDates();
  const formatClockTime = useClock();
  const anyOf = useAnyOf();

  const getText: Record<TShownState, () => string | undefined> = {
    sent: () => {
      if (!week.sent_at) return undefined;
      const params = { date: formatLong(dayOf(week.sent_at)), time: formatClockTime(week.sent_at) };
      if (!week.waits_for.length) return t("time_weeks.state.sent", params);
      return t("time_weeks.state.sent_to", { ...params, names: anyOf(week.waits_for), count: week.waits_for.length });
    },
    sent_back: () => t("time_weeks.state.sent_back", { count: sentBack }),
    approved: () =>
      week.decided_by && week.decided_at
        ? t("time_weeks.state.approved", { name: week.decided_by, date: formatLong(dayOf(week.decided_at)) })
        : undefined,
  };

  if (!week.asks_approval || week.state === "open") return null;
  const text = getText[week.state]();
  if (!text) return null;
  const { Icon, box, icon } = LOOKS[week.state];

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5", box)}>
      <Icon className={cn("size-4 shrink-0", icon)} aria-hidden />
      <p className="min-w-0 flex-1 text-body-xs-regular break-words text-primary">
        {text}
        {week.state === "approved" && week.can_edit && (
          <span className="block text-secondary">{t("time_weeks.state.approved_hint")}</span>
        )}
      </p>
      {week.state === "sent" && isOwn && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time_weeks.state.take_back")}
          loading={isBusy}
          onClick={onTakeBack}
        />
      )}
      {week.state === "sent_back" && isOwn && sentBack > 0 && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time_weeks.state.show")}
          onClick={onShowSentBack}
        />
      )}
    </div>
  );
}
