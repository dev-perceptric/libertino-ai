/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TPortalBudget } from "@plane/types";
// components
import { BudgetBar } from "@/components/budgets/budget-bar";
import { useDay } from "@/components/budgets/helper";
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { addDays, getPeriodOf } from "@/components/budgets/retainer/period-name";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { usePortal, usePortalBudgets } from "./context";

const CARDS = 3;

/** In a pause, what's left of the last month can't be used anymore. The months before it still say how they ended. */
const isLastMonth = (period: TPortalBudget["period"]) => !period?.next_id;

/** The one line a client looks for: "12h left in July", "14h so far", when it starts, or that it's paused. */
export const useBudgetAnswer = () => {
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  return useCallback(
    ({ starts_on, period, every, hours, is_finished, is_paused, paused_until }: TPortalBudget) => {
      if (is_paused && isLastMonth(period)) {
        if (!paused_until || !every) return t("retainers.badge.paused");
        const next = getPeriodOf(addDays(paused_until, 1), every);
        return t("retainers.badge.paused_until", { period: getPeriodName(next, every, true) });
      }
      if (starts_on && starts_on > today() && !is_finished)
        return t("portal_budget.starts", { date: formatDay(starts_on) });
      if (every && !period && !is_finished) return t("portal_budget.not_started");
      if (!hours) return undefined;
      const values = { period: period ? getPeriodName(period, every, true) : "" };
      const { left_minutes: left, used_open_minutes } = hours;
      if (left === null)
        return t(period ? "portal_budget.so_far_in" : "portal_budget.so_far", {
          ...values,
          hours: formatDuration(used_open_minutes),
        });
      if (left <= 0) return t(period ? "portal_budget.used_up_in" : "portal_budget.used_up", values);
      return t(period ? "portal_budget.left_in" : "portal_budget.left", { ...values, hours: formatDuration(left) });
    },
    [t, formatDay, formatDuration, getPeriodName]
  );
};

/** One budget in a list: its name, what's left, and the bar. */
export function PortalBudgetRow(props: { budget: TPortalBudget }) {
  const { budget } = props;
  const { hours, name, is_finished } = budget;
  // hooks
  const { portal, getPath } = usePortal();
  const { t } = useTranslation();
  const getAnswer = useBudgetAnswer();
  // derived values
  const answer = getAnswer(budget);
  const details = [portal.companies.length > 1 && budget.company_name, is_finished && t("portal_budget.finished")];
  const hasDetails = details.some(Boolean);

  return (
    <li>
      <Link
        href={getPath(`budget/${budget.id}`)}
        className="flex flex-col gap-2.5 px-4 py-3.5 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
      >
        <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <span className="min-w-0 text-body-sm-medium break-words text-primary">{name}</span>
          {answer && <span className="text-body-sm-regular text-secondary tabular-nums">{answer}</span>}
        </span>
        {hours?.available_minutes != null && !budget.is_paused && (
          <BudgetBar used={hours.used_minutes} total={hours.available_minutes} label={`${name}: ${answer ?? ""}`} />
        )}
        {hasDetails && (
          <span className="text-caption-md-regular text-tertiary">{details.filter(Boolean).join(" · ")}</span>
        )}
      </Link>
    </li>
  );
}

/** What's left of the budgets that are going on. Nothing for a client without any. */
export function PortalBudgetCards() {
  // hooks
  const { portal, getPath } = usePortal();
  const { t } = useTranslation();
  const { data, error, mutate } = usePortalBudgets(CARDS + 1);
  if (!portal.sections.includes("budget")) return null;
  // derived values
  const active = data?.results.filter(({ is_finished }) => !is_finished);
  if (active?.length === 0) return null;

  const renderContent = () => {
    if (active)
      return (
        <ul className="flex flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
          {active.slice(0, CARDS).map((budget) => (
            <PortalBudgetRow key={budget.id} budget={budget} />
          ))}
        </ul>
      );
    if (error) return <LoadErrorRow title={t("portal_budget.failed")} onRetry={() => void mutate()} />;
    return (
      <Loader>
        <Loader.Item height="72px" width="100%" />
      </Loader>
    );
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-body-sm-semibold text-tertiary">
          {t(active && active.length > 1 ? "portal_budget.title_many" : "portal_budget.title")}
        </h2>
        {active && active.length > CARDS && (
          <AnchorButton
            variant="secondary"
            size="sm"
            label={t("portal_budget.see_all")}
            render={<Link href={getPath("budget")} />}
          />
        )}
      </div>
      {renderContent()}
    </section>
  );
}
