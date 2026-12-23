/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import type { Ref } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TTimeEntryPayload, TUsedUpConflict, TWorkItemLine } from "@plane/types";
// components
import { usePeriodName } from "@/components/budgets/retainer/helper";
// local imports
import { useDuration } from "./helper";

type TLine = TWorkItemLine["lines"][number];

export const isUsedUp = (error: unknown): error is TUsedUpConflict =>
  (error as Partial<TUsedUpConflict> | undefined)?.code === "used_up";

/** How the hours of a line go on: "1h 15m left in July", or that it's used up. */
export const useLineHint = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  return useCallback(
    ({ left_minutes, when_used_up, period }: Pick<TLine, "left_minutes" | "when_used_up" | "period">) => {
      if (left_minutes === null) return undefined;
      const values = {
        hours: formatDuration(Math.abs(left_minutes)),
        period: period ? getPeriodName(period, period.every, true) : "",
      };
      if (left_minutes > 0) return t(period ? "budget_limits.entry.left_in" : "budget_limits.entry.left", values);
      if (when_used_up !== "tell")
        return t(period ? "budget_limits.entry.used_up_in" : "budget_limits.entry.used_up", values);
      // Work goes on, so this only says how far over it is
      if (left_minutes === 0) return t(period ? "budget_limits.entry.left_in" : "budget_limits.entry.left", values);
      return t(period ? "retainers.list.over" : "budgets.left.hours_over", values);
    },
    [t, formatDuration, getPeriodName]
  );
};

/** Time that doesn't fit on its line, with what someone was about to save. */
export type TFullLine = {
  conflict: TUsedUpConflict;
  data: TTimeEntryPayload;
  /** The part that counts for the line */
  minutes: number;
  period: TLine["period"] | undefined;
};

/** Says what doesn't fit. The focus comes here, because the buttons under it are other ones now. */
export function UsedUpMessage(props: { full: TFullLine; ref: Ref<HTMLParagraphElement> }) {
  const { full, ref } = props;
  const { conflict, minutes, period } = full;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  // derived values
  const left = conflict.left_minutes;
  const key = left > 0 ? "left" : "none";

  return (
    <p
      ref={ref}
      tabIndex={-1}
      className="rounded-lg border border-warning-strong bg-warning-subtle px-3 py-2.5 text-body-sm-medium text-primary tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
    >
      {t(`budget_limits.question.${key}${period ? "_in" : ""}`, {
        line: conflict.line_name,
        left: formatDuration(left),
        minutes: formatDuration(minutes),
        period: period ? getPeriodName(period, period.every, true) : "",
      })}
    </p>
  );
}

type TAnswer = "is_confirmed" | "split" | "without";

const ANSWERS: Record<TAnswer, Partial<TTimeEntryPayload>> = {
  is_confirmed: { is_confirmed: true },
  split: { split: true },
  without: { service_id: null },
};

/** What someone can do with time that doesn't fit. They stand in for the Save button. */
export function UsedUpActions(props: {
  full: TFullLine;
  busy: boolean;
  onSave: (data: TTimeEntryPayload, isSplit: boolean) => void;
  cancelLabel: string;
  onCancel: () => void;
}) {
  const { full, busy, onSave, cancelLabel, onCancel } = props;
  const { conflict, data } = full;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const left = conflict.left_minutes;
  const canSplit = !conflict.can_go_on && left > 0 && data.minutes > 1;
  const save = (answer: TAnswer) => onSave({ ...data, ...ANSWERS[answer] }, answer === "split");
  const isOnly = !conflict.can_go_on && !canSplit;

  return (
    <div className="flex w-full flex-col gap-2">
      {conflict.can_go_on && (
        <Button
          variant="primary"
          size="md"
          stretch="full"
          label={t("budget_limits.question.save_anyway")}
          loading={busy}
          onClick={() => save("is_confirmed")}
        />
      )}
      {canSplit && (
        <Button
          variant="primary"
          size="md"
          stretch="full"
          label={t("budget_limits.question.split", { left: formatDuration(left) })}
          loading={busy}
          onClick={() => save("split")}
        />
      )}
      <Button
        variant={isOnly ? "primary" : "secondary"}
        size="md"
        stretch="full"
        label={t(canSplit ? "budget_limits.question.save_all_without" : "budget_limits.question.save_without")}
        loading={isOnly && busy}
        disabled={!isOnly && busy}
        onClick={() => save("without")}
      />
      <Button variant="ghost" size="md" stretch="full" label={cancelLabel} onClick={onCancel} />
    </div>
  );
}
