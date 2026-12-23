/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { useDay } from "./helper";

/** Hours per week, with a line for an even pace when the budget has a first and a last day. */
export function WeeksChart(props: { weeks: TBudgetDetail["weeks"]; paceMinutes: number | null }) {
  const { weeks, paceMinutes } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  // derived values
  const highest = Math.max(...weeks.map(({ minutes }) => minutes), paceMinutes ?? 0, 1);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-md-semibold text-primary">{t("budgets.left.per_week")}</h2>
      <div className="flex flex-col gap-2 rounded-lg border border-subtle px-4 pt-8 pb-3">
        <div className="relative border-b border-subtle">
          {/* How high the chart goes. Every bar says its own hours to a screen reader and on hover */}
          <span aria-hidden className="absolute inset-x-0 top-0 border-t border-subtle" />
          <span aria-hidden className="absolute start-0 bottom-full pb-0.5 text-caption-md-regular text-tertiary">
            {formatDuration(highest)}
          </span>
          <ol className="relative flex h-32 items-end gap-1">
            {weeks.map(({ start, minutes }) => {
              const label = t("budgets.left.week_of", { date: formatDay(start, true), hours: formatDuration(minutes) });
              return (
                <li key={start} title={label} className="flex h-full max-w-12 flex-1 items-end">
                  <span className="sr-only">{label}</span>
                  <span
                    aria-hidden
                    className="min-h-px w-full rounded-t-sm bg-accent-primary"
                    style={{ height: `${(minutes / highest) * 100}%` }}
                  />
                </li>
              );
            })}
          </ol>
          {paceMinutes !== null && (
            <span
              aria-hidden
              className="absolute inset-x-0 border-t border-dashed border-strong"
              style={{ bottom: `${(paceMinutes / highest) * 100}%` }}
            />
          )}
        </div>
        <div aria-hidden className="flex justify-between text-caption-md-regular text-tertiary">
          <span>{formatDay(weeks[0].start, true)}</span>
          {weeks.length > 1 && <span>{formatDay(weeks[weeks.length - 1].start, true)}</span>}
        </div>
        {paceMinutes !== null && (
          <p className="flex items-center gap-2 text-caption-md-regular text-secondary">
            <span aria-hidden className="w-4 border-t border-dashed border-strong" />
            {t("budgets.left.pace", { hours: formatDuration(paceMinutes) })}
          </p>
        )}
      </div>
    </section>
  );
}
