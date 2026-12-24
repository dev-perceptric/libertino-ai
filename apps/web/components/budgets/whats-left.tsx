/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine, TEvery } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { Answer } from "./answer";
import { BudgetBar } from "./budget-bar";
import {
  getBarMinutes,
  getWaitingInBar,
  useDay,
  useHoursLabel,
  useIncludedLabel,
  useMoney,
  useMoneyLabel,
} from "./helper";
import { usePeriodName } from "./retainer/helper";
import { LineMonthNote } from "./retainer/line-month-note";
import { MonthAnswer } from "./retainer/month-answer";
import { MonthsChart } from "./retainer/months-chart";
import type { TRetainerState } from "./retainer/terms";
import { getRetainerState, hasHours } from "./retainer/terms";
import { useExtraHours, useWhereFrom } from "./retainer/where-from";
import { WeeksChart } from "./weeks-chart";

const join = (parts: (string | false)[]) => parts.filter(Boolean).join(" · ");

type Props = {
  budget: TBudgetDetail;
  /** The reader's day */
  today: string;
  /** Shows a month of a retainer. */
  onShow: (periodId: string) => void;
  onEdit: () => void;
  onAddLines: () => void;
  onPlaceTime: () => void;
  onPlaceExpenses: () => void;
};

/** A cost, or a fixed price that nobody logged time on. */
const isWithoutHours = ({ billing, planned_minutes, used_minutes }: TBudgetLine) =>
  billing === "cost" || (billing === "fixed" && planned_minutes === null && !used_minutes);

/** The one answer people come for: how many hours and how much money are left, and where they went. */
export function WhatsLeft(props: Props) {
  const { budget, today, onShow, onEdit, onAddLines, onPlaceTime, onPlaceExpenses } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getHoursLabel = useHoursLabel();
  const getMoneyLabel = useMoneyLabel();
  const getPeriodName = usePeriodName();
  const getWhereFrom = useWhereFrom();
  const getExtra = useExtraHours();
  const getIncluded = useIncludedLabel();
  // derived values
  const { every, period } = budget;
  const { currency, lines, used, used_minutes, planned_minutes, left_minutes, used_open_minutes } = budget;
  const isActive = budget.state === "active";
  const canChange = budget.can_edit && isActive;
  const total = budget.total ?? null;
  const left = budget.left ?? null;
  // Hours that are over on one line while others have some left
  const isPartlyOver = budget.over_minutes > 0 && (left_minutes ?? 0) >= 0;
  const hasMonths = Boolean(every && period) && hasHours(budget.periods);
  const hasWeeks = !every && used_minutes > 0 && budget.weeks.length > 0;
  // Only there with money, and with invoices turned on
  const invoicing = (["invoiced", "on_drafts", "to_invoice"] as const).flatMap((key) =>
    Number(budget[key] ?? 0) ? [t(`invoices.budget.${key}`, { amount: formatMoney(budget[key] ?? "0", currency) })] : []
  );
  const isOpen = lines.some((line) => line.billing === "hours" && line.quantity === null);

  const getStateText = (state: TRetainerState, length: TEvery) => {
    const date = "date" in state ? formatDay(state.date) : "";
    // Only people who can change it can resume it
    const isForMember = state.kind === "paused" && !budget.can_edit;
    return t(`retainers.state.${isForMember ? "paused_member" : state.kind}`, { every: length, date });
  };
  const waiting = getWaitingInBar(lines);

  const getWaiting = (minutes: number) =>
    minutes > 0 && t("time_weeks.budget.waiting", { hours: formatDuration(minutes) });

  if (lines.length === 0)
    return (
      <EmptyStateCompact
        assetKey="estimate"
        title={t("budgets.left.no_lines")}
        actions={
          canChange ? [{ label: t("budgets.left.add_lines"), variant: "primary", onClick: onAddLines }] : undefined
        }
        rootClassName="py-10"
      />
    );

  const state = getRetainerState(budget, today);
  if (every && state && !period)
    return (
      <EmptyStateCompact
        assetKey="estimate"
        title={getStateText(state, every)}
        actions={
          state.kind === "no_start" && canChange
            ? [{ label: t("budgets.edit.action"), variant: "primary", onClick: onEdit }]
            : undefined
        }
        rootClassName="py-10"
      />
    );

  /** Where the hours of a line in a retainer came from, and where the ones over it go. */
  const renderMonth = (line: TBudgetLine) => {
    if (!every || !period || !line.month) return null;
    const { own_minutes, sources, extra_minutes } = line.month;
    const notes = [
      getWhereFrom(period, every, own_minutes, sources),
      line.extra && extra_minutes > 0 && getExtra(period, every, line.extra, extra_minutes),
    ].filter(Boolean);
    if (notes.length === 0) return null;
    return <p className="text-caption-md-regular text-tertiary tabular-nums">{notes.join(" · ")}</p>;
  };

  const getMoney = (line: TBudgetLine, amount: string) => {
    // The fee is the same however much is used of it
    if (every && period && line.month?.fee)
      return [
        t("retainers.answer.fee", {
          amount: formatMoney(line.month.fee, currency),
          period: getPeriodName(period, every, true),
        }),
        Number(line.month.extra) > 0 &&
          t("retainers.answer.extra", { amount: formatMoney(line.month.extra ?? 0, currency) }),
      ]
        .filter(Boolean)
        .join(" ");
    if (!line.total) return t("budgets.left.money_used", { amount: formatMoney(amount, currency) });
    return t("budgets.left.money_used_of", {
      used: formatMoney(amount, currency),
      total: formatMoney(line.total, currency),
    });
  };

  const renderLine = (line: TBudgetLine) => (
    <li key={line.id} className="flex flex-col gap-2 px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 text-body-sm-medium break-words text-primary">{line.name}</span>
          {line.is_closed && <Badge variant="neutral" size="sm" label={t("budgets.left.closed")} />}
        </span>
        {/* What costs come to says more than the word. People without money only get the word */}
        <span
          className={cn(
            "text-body-xs-medium tabular-nums",
            (line.left_minutes ?? 0) < 0 ? "text-danger-primary" : "text-secondary"
          )}
        >
          {isWithoutHours(line) ? t(`budgets.billing.${line.billing}`) : line.month !== null && getHoursLabel(line)}
        </span>
      </div>
      {line.planned_minutes !== null && line.billing !== "cost" && (
        <BudgetBar
          used={line.used_minutes}
          total={line.planned_minutes}
          nearly={budget.warn_first}
          waitingMinutes={line.waiting_minutes}
          label={`${line.name}: ${join([getHoursLabel(line), getWaiting(line.waiting_minutes)])}`}
        />
      )}
      {line.billing === "cost" && line.used !== undefined && Number(line.total ?? 0) > 0 && (
        <BudgetBar
          used={Number(line.used)}
          total={Number(line.total)}
          nearly={budget.warn_first}
          label={`${line.name}: ${getMoney(line, line.used)}`}
        />
      )}
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 text-caption-md-regular text-tertiary tabular-nums">
        <span>
          {line.billing !== "cost" &&
            join([
              line.planned_minutes !== null &&
                t("budgets.left.hours_used_of", {
                  used: formatDuration(line.used_minutes),
                  total: formatDuration(line.planned_minutes),
                }),
              getWaiting(line.waiting_minutes),
            ])}
        </span>
        {line.used !== undefined && line.billing !== "not_billed" && <span>{getMoney(line, line.used)}</span>}
      </div>
      {(line.over_sold_minutes ?? 0) > 0 && (
        <p className="text-caption-md-regular text-secondary">
          {t("planned_hours.over_sold", { hours: formatDuration(line.over_sold_minutes ?? 0) })}
        </p>
      )}
      {every && renderMonth(line)}
      {every && <LineMonthNote budget={budget} line={line} />}
      {!every && line.given_away_minutes > 0 && (
        <p className="text-caption-md-regular text-danger-primary">
          {t("budgets.left.given_away", { hours: formatDuration(line.given_away_minutes) })}
        </p>
      )}
    </li>
  );

  return (
    <div className="flex flex-col gap-8">
      {budget.unplaced_minutes > 0 && (
        <Banner
          size="md"
          variant="info"
          placement="inline"
          title={t("budgets.left.unplaced", { hours: formatDuration(budget.unplaced_minutes) })}
          actions={
            budget.can_place_time && (
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t("budgets.left.place")}
                onClick={onPlaceTime}
              />
            )
          }
        />
      )}
      {state && <Banner size="md" variant="info" placement="inline" title={getStateText(state, every || "month")} />}
      <div className="flex flex-col gap-3">
        {every && period?.state === "closed" && (
          <p className="text-body-sm-regular text-secondary">
            {t("retainers.state.closed", { period: getPeriodName(period, every) })}
          </p>
        )}
        {every && period ? (
          <MonthAnswer budget={budget} period={period} every={every} />
        ) : (
          <div className={cn("grid gap-4", used !== undefined && "md:grid-cols-2")}>
            <Answer
              title={getHoursLabel(budget)}
              isOver={(left_minutes ?? 0) < 0}
              notes={[
                planned_minutes === null
                  ? t(isOpen ? "budgets.left.as_we_go" : "budgets.left.nothing_planned")
                  : join([
                      t("budgets.left.hours_used_of", {
                        used: formatDuration(budget.used_of_planned_minutes),
                        total: formatDuration(planned_minutes),
                      }),
                      used_open_minutes > 0 &&
                        t("budgets.left.hours_open", { hours: formatDuration(used_open_minutes) }),
                      isPartlyOver && t("budgets.left.over_lines", { hours: formatDuration(budget.over_minutes) }),
                      getWaiting(budget.waiting_minutes),
                    ]),
                getIncluded(budget),
              ]}
            >
              {planned_minutes !== null && (
                <BudgetBar
                  size="md"
                  used={getBarMinutes(budget)}
                  total={planned_minutes}
                  nearly={budget.warn_first}
                  waitingMinutes={waiting}
                  label={join([getHoursLabel(budget), getWaiting(waiting)])}
                />
              )}
            </Answer>
            {used !== undefined && (
              <Answer
                title={getMoneyLabel({ used, left }, currency)}
                isOver={Number(left ?? 0) < 0}
                notes={[
                  [
                    total !== null &&
                      t("budgets.left.money_used_of", {
                        used: formatMoney(budget.used_of_total ?? 0, currency),
                        total: formatMoney(total, currency),
                      }),
                    total !== null &&
                      Number(budget.used_open) > 0 &&
                      t("budgets.left.money_open", { amount: formatMoney(budget.used_open ?? 0, currency) }),
                    budget.earned !== undefined &&
                      t("budgets.left.earned", { amount: formatMoney(budget.earned, currency) }),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ]}
              >
                {total !== null && (
                  <BudgetBar
                    size="md"
                    used={Number(budget.used_of_total)}
                    total={Number(total)}
                    nearly={budget.warn_first}
                    label={getMoneyLabel({ used, left }, currency)}
                  />
                )}
              </Answer>
            )}
          </div>
        )}
        {invoicing.length > 0 && (
          <p className="text-body-sm-regular text-secondary tabular-nums">{invoicing.join(" · ")}</p>
        )}
        {budget.runs_out_on && (
          <p className="text-body-sm-regular text-secondary">
            {t("budgets.left.runs_out", { date: formatDay(budget.runs_out_on) })}
          </p>
        )}
      </div>
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)] items-start gap-8",
          (hasMonths || hasWeeks) && "xl:grid-cols-[minmax(0,1fr)_22rem]"
        )}
      >
        <section className="flex flex-col gap-3">
          <h2 className="text-body-md-semibold text-primary">{t("budgets.left.by_line")}</h2>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {lines.map(renderLine)}
            {budget.off_lines && (
              <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-3.5">
                <span className="text-body-sm-medium text-primary">{t("expenses.lines.none")}</span>
                <span className="flex items-center gap-3 text-body-xs-medium text-secondary tabular-nums">
                  {formatMoney(budget.off_lines.used, currency)}
                  {canChange && (
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("expenses.lines.put")}
                      onClick={onPlaceExpenses}
                    />
                  )}
                </span>
              </li>
            )}
          </ul>
        </section>
        {every && period && hasMonths && (
          <MonthsChart
            title={t("retainers.chart.title")}
            periods={budget.periods}
            every={every}
            shownId={period.id}
            onShow={onShow}
          />
        )}
        {hasWeeks && <WeeksChart weeks={budget.weeks} paceMinutes={budget.pace_minutes} />}
      </div>
    </div>
  );
}
