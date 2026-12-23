/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sumBy } from "lodash-es";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { BudgetBar } from "./budget-bar";
import { useDay, useHoursLabel, useMoney, useMoneyLabel } from "./helper";
import { WeeksChart } from "./weeks-chart";

const join = (parts: (string | false)[]) => parts.filter(Boolean).join(" · ");

type Props = {
  budget: TBudgetDetail;
  onAddLines: () => void;
  onPlaceTime: () => void;
};

/** The one answer people come for: how many hours and how much money are left, and where they went. */
export function WhatsLeft(props: Props) {
  const { budget, onAddLines, onPlaceTime } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getHoursLabel = useHoursLabel();
  const getMoneyLabel = useMoneyLabel();
  // derived values
  const { currency, lines, used, used_minutes, planned_minutes, left_minutes, used_open_minutes } = budget;
  const isActive = budget.state === "active";
  const canChange = budget.can_edit && isActive;
  const total = budget.total ?? null;
  const left = budget.left ?? null;
  // Hours on lines without a plan aren't in the bar
  const waiting = sumBy(
    lines.filter((line) => line.planned_minutes !== null),
    "waiting_minutes"
  );
  const isOpen = lines.some((line) => line.billing === "hours" && line.quantity === null);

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

  const renderLine = (line: TBudgetLine) => (
    <li key={line.id} className="flex flex-col gap-2 px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-body-sm-medium text-primary">{line.name}</span>
          {line.is_closed && <Badge variant="neutral" size="sm" label={t("budgets.left.closed")} />}
        </span>
        <span
          className={cn(
            "text-body-xs-medium tabular-nums",
            (line.left_minutes ?? 0) < 0 ? "text-danger-primary" : "text-secondary"
          )}
        >
          {line.billing === "cost" ? t("budgets.billing.cost") : getHoursLabel(line)}
        </span>
      </div>
      {line.planned_minutes !== null && line.billing !== "cost" && (
        <BudgetBar
          used={line.used_minutes}
          total={line.planned_minutes}
          waitingMinutes={line.waiting_minutes}
          label={`${line.name}: ${join([getHoursLabel(line), getWaiting(line.waiting_minutes)])}`}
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
        {line.used !== undefined && line.billing !== "not_billed" && (
          <span>
            {line.total
              ? t("budgets.left.money_used_of", {
                  used: formatMoney(line.used, currency),
                  total: formatMoney(line.total, currency),
                })
              : t("budgets.left.money_used", { amount: formatMoney(line.used, currency) })}
          </span>
        )}
      </div>
      {line.given_away_minutes > 0 && (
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
      <div className="flex flex-col gap-3">
        <div className={cn("grid gap-4", used !== undefined && "md:grid-cols-2")}>
          <Answer
            title={getHoursLabel(budget)}
            isOver={(left_minutes ?? 0) < 0}
            note={
              planned_minutes === null
                ? t(isOpen ? "budgets.left.as_we_go" : "budgets.left.nothing_planned")
                : join([
                    t("budgets.left.hours_used_of", {
                      used: formatDuration(budget.used_of_planned_minutes),
                      total: formatDuration(planned_minutes),
                    }),
                    used_open_minutes > 0 && t("budgets.left.hours_open", { hours: formatDuration(used_open_minutes) }),
                    getWaiting(budget.waiting_minutes),
                  ])
            }
          >
            {planned_minutes !== null && (
              <BudgetBar
                size="md"
                used={budget.used_of_planned_minutes}
                total={planned_minutes}
                waitingMinutes={waiting}
                label={join([getHoursLabel(budget), getWaiting(waiting)])}
              />
            )}
          </Answer>
          {used !== undefined && (
            <Answer
              title={getMoneyLabel({ used, left }, currency)}
              isOver={Number(left ?? 0) < 0}
              note={[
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
                .join(" · ")}
            >
              {total !== null && (
                <BudgetBar
                  size="md"
                  used={Number(budget.used_of_total)}
                  total={Number(total)}
                  label={getMoneyLabel({ used, left }, currency)}
                />
              )}
            </Answer>
          )}
        </div>
        {budget.runs_out_on && (
          <p className="text-body-sm-regular text-secondary">
            {t("budgets.left.runs_out", { date: formatDay(budget.runs_out_on) })}
          </p>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="flex flex-col gap-3">
          <h2 className="text-body-md-semibold text-primary">{t("budgets.left.by_line")}</h2>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {lines.map(renderLine)}
          </ul>
        </section>
        {used_minutes > 0 && budget.weeks.length > 0 && (
          <WeeksChart weeks={budget.weeks} paceMinutes={budget.pace_minutes} />
        )}
      </div>
    </div>
  );
}

function Answer(props: { title: string; note: string; isOver: boolean; children: React.ReactNode }) {
  const { title, note, isOver, children } = props;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-subtle px-5 py-4">
      <p className={cn("text-h3-semibold tabular-nums", isOver ? "text-danger-primary" : "text-primary")}>{title}</p>
      {children}
      <p className="text-body-xs-regular text-tertiary tabular-nums">{note}</p>
    </div>
  );
}
