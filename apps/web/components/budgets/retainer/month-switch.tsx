/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TBudgetPeriod, TEvery } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// local imports
import { usePeriodName } from "./helper";
import type { TPeriodDates } from "./period-name";
import { addDays, getPeriodOf } from "./period-name";

type Props = {
  period: Pick<TBudgetPeriod, "id" | "starts_on" | "ends_on" | "previous_id" | "next_id">;
  every: TEvery;
  /** The months there are, for their names. */
  periods: (TPeriodDates & { id: string })[];
  /** Goes to a month. Without one it's the month with today in it. */
  onShow: (periodId?: string) => void;
};

/** One month back, one month on, and back to this one. */
export function MonthSwitch(props: Props) {
  const { period, every, periods, onShow } = props;
  // hooks
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  // derived values
  const day = today();
  const isIn = ({ starts_on, ends_on }: TPeriodDates) => starts_on <= day && day <= ends_on;
  const steps = {
    previous: { id: period.previous_id, icon: ChevronLeftOutline, day: addDays(period.starts_on, -1) },
    next: { id: period.next_id, icon: ChevronRightOutline, day: addDays(period.ends_on, 1) },
  };

  const renderStep = ({ id, icon, day: near }: (typeof steps)["previous" | "next"]) => {
    // A pause can lie between two months
    const other = periods.find((item) => item.id === id) ?? getPeriodOf(near, every);
    return (
      <IconButton
        variant="ghost"
        size="md"
        aria-label={t("retainers.switch.show", { period: getPeriodName(other, every) })}
        icon={
          <span className="inline-flex rtl:rotate-180">
            <Icon icon={icon} />
          </span>
        }
        disabled={!id}
        onClick={() => id && onShow(id)}
      />
    );
  };

  return (
    <div
      role="group"
      aria-label={t("retainers.switch.label")}
      className="-ms-1.5 flex min-h-8 flex-wrap items-center gap-1"
    >
      {renderStep(steps.previous)}
      <h2 aria-live="polite" className="min-w-28 text-center text-body-md-semibold text-primary">
        {getPeriodName(period, every)}
      </h2>
      {renderStep(steps.next)}
      {!isIn(period) && periods.some(isIn) && (
        <span className="ms-2">
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("retainers.switch.current", { every })}
            onClick={() => onShow()}
          />
        </span>
      )}
    </div>
  );
}
