/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TProjectBar } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";

/** "44h left of 100h", "4h over", or nothing without hours to compare with. */
const useBarText = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return ({ planned_minutes: planned, left_minutes: left }: TProjectBar): string | undefined => {
    if (planned === null || left === null) return undefined;
    if (left < 0) return t("left_to_plan.bar.over", { hours: formatDuration(-left) });
    if (!left) return t("left_to_plan.bar.all_planned", { planned: formatDuration(planned) });
    return t("left_to_plan.bar.left", { left: formatDuration(left), planned: formatDuration(planned) });
  };
};

/** All the numbers behind the bar of a project, one on each line. */
export const useBarDetails = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return useCallback(
    (bar: TProjectBar | undefined): string[] => {
      if (!bar) return [];
      const { planned_minutes: planned, left_minutes: left, maybe_minutes: maybe, without_line_minutes: without } = bar;
      return [
        ...(planned === null
          ? []
          : [
              t("left_to_plan.bar.sold", { hours: formatDuration(planned) }),
              t("left_to_plan.bar.worked", { hours: formatDuration(bar.worked_minutes) }),
              t("left_to_plan.bar.booked", { hours: formatDuration(bar.booked_minutes) }),
            ]),
        ...(maybe ? [t("left_to_plan.bar.maybe", { hours: formatDuration(maybe) })] : []),
        ...(left === null
          ? []
          : [
              left < 0
                ? t("left_to_plan.bar.over", { hours: formatDuration(-left) })
                : t("left_to_plan.bar.to_plan", { hours: formatDuration(left) }),
            ]),
        ...(without ? [t("left_to_plan.bar.without_line", { hours: formatDuration(without) })] : []),
        ...(bar.has_hidden ? [t("left_to_plan.bar.hidden")] : []),
      ];
    },
    [t, formatDuration]
  );
};

/** Lines over the bar for what isn't certain yet, in the color of what's booked. */
const MAYBE = "bg-[repeating-linear-gradient(135deg,var(--background-color-accent-primary)_0_2px,transparent_2px_4px)]";

/** Of the hours that were sold: what's worked, what's booked and what nobody is planned for. The text says it too. */
export function ProjectBar({ bar }: { bar: TProjectBar }) {
  // hooks
  const getText = useBarText();
  // derived values
  const text = getText(bar);
  if (!text) return null;
  const { planned_minutes: planned, worked_minutes: worked, booked_minutes: booked, maybe_minutes: maybe = 0 } = bar;
  const isOver = (bar.left_minutes ?? 0) < 0;
  const whole = Math.max(planned ?? 0, worked + booked, 1);
  const free = Math.max(0, whole - worked - booked);
  const parts = [
    { key: "worked", minutes: worked, style: isOver ? "bg-danger-primary" : "bg-(--text-color-secondary)" },
    { key: "booked", minutes: booked, style: isOver ? "bg-danger-secondary" : "bg-accent-primary" },
    { key: "maybe", minutes: Math.min(maybe, free), style: MAYBE },
  ];

  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden="true" className="flex h-1 min-w-8 grow gap-px overflow-hidden rounded-full bg-layer-3">
        {parts.map(
          ({ key, minutes, style }) =>
            minutes > 0 && <span key={key} className={style} style={{ width: `${(minutes / whole) * 100}%` }} />
        )}
      </span>
      <span
        className={cn(
          "shrink-0 text-caption-sm-regular tabular-nums",
          isOver ? "text-danger-primary" : "text-tertiary"
        )}
      >
        {text}
      </span>
    </span>
  );
}
