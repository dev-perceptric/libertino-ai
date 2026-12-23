/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TEvery, TRetainerMonth } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { usePeriodName } from "./helper";

// As many as fit on a phone with room for a finger
const MAX_BARS = 12;
/** In rem, the most a bar gets. */
const BAR_WIDTH = 6;

type Props = {
  title: string;
  periods: Pick<TRetainerMonth, "id" | "starts_on" | "ends_on" | "used_minutes" | "available_minutes">[];
  every: TEvery;
  shownId: string;
  onShow: (periodId: string) => void;
};

/** Hours used in each month, with a mark for the hours that were there. A bar opens its month. */
export function MonthsChart(props: Props) {
  const { title, every, shownId, onShow } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  // derived values
  const day = today();
  const periods = props.periods.slice(-MAX_BARS);
  const highest = Math.max(
    ...periods.map(({ used_minutes, available_minutes }) => Math.max(used_minutes, available_minutes ?? 0)),
    1
  );
  const getShare = (minutes: number) => `${(Math.max(0, minutes) / highest) * 100}%`;
  const hasEarly = periods.some(({ starts_on }) => starts_on > day);
  const hasMarks = periods.some(({ available_minutes }) => available_minutes !== null);
  const getLabel = (period: Props["periods"][number]) => {
    const name = getPeriodName(period, every);
    const used = formatDuration(period.used_minutes);
    return period.available_minutes === null
      ? t("retainers.chart.bar_open", { period: name, used })
      : t("retainers.chart.bar", {
          period: name,
          used,
          available: formatDuration(Math.max(0, period.available_minutes)),
        });
  };
  // The names of the first and last month sit under their bars
  const width = `${periods.length * BAR_WIDTH}rem`;
  const first = periods[0];
  const last = periods[periods.length - 1];

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="text-body-md-semibold text-primary">{title}</h2>
      <div className="flex flex-col gap-2 rounded-lg border border-subtle px-4 pt-8 pb-3">
        <div className="relative border-b border-subtle" style={{ maxWidth: width }}>
          {/* How high the chart goes. Every bar says its own hours to a screen reader and on hover */}
          <span aria-hidden className="absolute inset-x-0 top-0 border-t border-subtle" />
          <span aria-hidden className="absolute start-0 bottom-full pb-0.5 text-caption-md-regular text-tertiary">
            {formatDuration(highest)}
          </span>
          <ol className="relative flex h-32 items-end">
            {periods.map((period) => {
              const label = getLabel(period);
              const isShown = period.id === shownId;
              const isEarly = period.starts_on > day;
              return (
                <li key={period.id} className="flex h-full min-w-0 flex-1">
                  <button
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-current={isShown ? "true" : undefined}
                    onClick={() => onShow(period.id)}
                    className={cn(
                      "relative flex size-full items-end rounded-t-sm px-0.5 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid",
                      isShown && "bg-layer-transparent-active"
                    )}
                  >
                    <span
                      className="min-h-px w-full rounded-t-sm bg-accent-primary"
                      style={{ height: getShare(period.used_minutes) }}
                    />
                    {isEarly && period.available_minutes !== null && (
                      <span
                        className="absolute inset-x-0.5 bottom-0 rounded-t-sm border border-b-0 border-current text-primary"
                        style={{ height: getShare(period.available_minutes) }}
                      />
                    )}
                    {!isEarly && period.available_minutes !== null && (
                      <span
                        className="absolute inset-x-0 border-t-2 border-current text-primary"
                        style={{ bottom: getShare(period.available_minutes) }}
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div
          aria-hidden
          className="flex justify-between gap-2 text-caption-md-regular text-tertiary"
          style={{ maxWidth: width }}
        >
          <span>{getPeriodName(first, every)}</span>
          {last !== first && <span>{getPeriodName(last, every)}</span>}
        </div>
        {hasMarks && (
          <p className="flex items-center gap-2 text-caption-md-regular text-secondary">
            <span aria-hidden className="w-4 shrink-0 border-t-2 border-current text-primary" />
            {t("retainers.chart.available")}
          </p>
        )}
        {hasEarly && (
          <p className="flex items-center gap-2 text-caption-md-regular text-secondary">
            <span aria-hidden className="h-3 w-4 shrink-0 rounded-t-sm border border-b-0 border-current text-primary" />
            {t("retainers.chart.early")}
          </p>
        )}
      </div>
    </section>
  );
}
