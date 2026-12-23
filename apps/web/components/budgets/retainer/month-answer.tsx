/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetPeriod, TEvery, TExtraHours } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { Answer } from "../answer";
import { BudgetBar } from "../budget-bar";
import { getBarMinutes, getWaitingInBar, useHoursLabel, useIncludedLabel, useMoney } from "../helper";
import { usePeriodName } from "./helper";
import { useExtraHours, useWhereFrom } from "./where-from";

const RULES: TExtraHours[] = ["given_away", "billed", "from_next"];

/** What's left of the hours in one month, where they came from, and the fee. */
export function MonthAnswer(props: { budget: TBudgetDetail; period: TBudgetPeriod; every: TEvery }) {
  const { budget, period, every } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getHoursLabel = useHoursLabel();
  const getPeriodName = usePeriodName();
  const getWhereFrom = useWhereFrom();
  const getExtra = useExtraHours();
  const getIncluded = useIncludedLabel();
  // derived values
  const { currency, lines, planned_minutes, left_minutes } = budget;
  const title = getHoursLabel(budget);
  const waiting = getWaitingInBar(lines);
  const getWaiting = (minutes: number) =>
    minutes > 0 && t("time_weeks.budget.waiting", { hours: formatDuration(minutes) });
  const sources = lines.flatMap(({ month }) => month?.sources ?? []);
  const extraBy = RULES.map((rule) => ({
    rule,
    minutes: lines.reduce((sum, line) => (line.extra === rule ? sum + (line.month?.extra_minutes ?? 0) : sum), 0),
  })).filter(({ minutes }) => minutes > 0);
  const billed = extraBy.find(({ rule }) => rule === "billed");

  return (
    <div className={cn("grid gap-4", period.fee !== undefined && "md:grid-cols-2")}>
      <Answer
        title={title}
        isOver={(left_minutes ?? 0) < 0}
        notes={
          planned_minutes === null
            ? [t("budgets.left.nothing_planned"), getIncluded(budget)]
            : [
                t("budgets.left.hours_used_of", {
                  used: formatDuration(budget.used_of_planned_minutes),
                  total: formatDuration(planned_minutes),
                }),
                getWaiting(budget.waiting_minutes),
                getWhereFrom(period, every, period.own_minutes, sources),
                ...extraBy.map(({ rule, minutes }) => getExtra(period, every, rule, minutes)),
                getIncluded(budget),
              ]
        }
      >
        {planned_minutes !== null && (
          <BudgetBar
            size="md"
            used={getBarMinutes(budget)}
            total={planned_minutes}
            nearly={budget.warn_first}
            waitingMinutes={waiting}
            label={[title, getWaiting(waiting)].filter(Boolean).join(" · ")}
          />
        )}
      </Answer>
      {period.fee !== undefined && (
        <Answer
          title={t("retainers.answer.fee", {
            amount: formatMoney(period.fee, currency),
            period: getPeriodName(period, every, true),
          })}
          notes={[
            billed &&
              t("retainers.answer.extra_billed", {
                amount: formatMoney(period.extra ?? 0, currency),
                hours: formatDuration(billed.minutes),
              }),
            // Once it's over, all of it is earned
            period.ends_on >= today() &&
              budget.earned !== undefined &&
              t("budgets.left.earned", { amount: formatMoney(budget.earned, currency) }),
          ]}
        />
      )}
    </div>
  );
}
