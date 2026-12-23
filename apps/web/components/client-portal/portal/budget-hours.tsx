/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TPortalBudget, TPortalTimeRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { portalService, usePortal } from "./context";
import { PortalListLoader } from "./load-states";

const ROWS_PER_PAGE = 20;

function HoursRow(props: { row: TPortalTimeRow; showsLine: boolean }) {
  const { row, showsLine } = props;
  // hooks
  const { getPath } = usePortal();
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  // derived values
  const work = row.work_item ?? t("portal_budget.other_work");
  const details = [formatDay(row.date), showsLine && row.line_name, row.person];

  return (
    <li className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        {row.item_id ? (
          <Link
            href={getPath(`requests/${row.item_id}`)}
            className="self-start rounded-sm text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
          >
            {work}
          </Link>
        ) : (
          <span className="text-body-sm-medium break-words text-primary">{work}</span>
        )}
        {row.note && <p className="text-body-xs-regular break-words text-secondary">{row.note}</p>}
        <span className="text-caption-md-regular break-words text-tertiary">{details.filter(Boolean).join(" · ")}</span>
      </div>
      <span className="shrink-0 text-body-sm-medium text-primary tabular-nums">{formatDuration(row.minutes)}</span>
    </li>
  );
}

/** What the hours went to, the newest first. It adds up to what's used. */
export function PortalBudgetHours(props: { budget: TPortalBudget }) {
  const { budget } = props;
  const { period, every } = budget;
  // hooks
  const { slug, preview } = usePortal();
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  const { list, error, isLoadingMore, loadMore, reload } = usePagedList(
    `PORTAL_BUDGET_TIME_${budget.id}_${period?.id ?? ""}_${preview ?? ""}`,
    (offset, limit) => portalService.budgetTime(slug, budget.id, { offset, limit, period: period?.id, preview }),
    { pageSize: ROWS_PER_PAGE }
  );
  // derived values
  const hasLines = budget.lines.filter(({ billing }) => billing === "hours").length > 1;

  const renderContent = () => {
    if (list?.results.length)
      return (
        <>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {list.results.map((row) => (
              <HoursRow key={row.id} row={row} showsLine={hasLines} />
            ))}
          </ul>
          {error && <LoadErrorRow title={t("portal_budget.failed_hours")} onRetry={reload} />}
          {!error && list.results.length < list.total && (
            <span className="self-start">
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("portal_budget.more")}
                loading={isLoadingMore}
                onClick={loadMore}
              />
            </span>
          )}
        </>
      );
    if (list)
      return (
        <p className="text-body-sm-regular text-tertiary">
          {period
            ? t("portal_budget.hours_empty_in", { period: getPeriodName(period, every, true) })
            : t("portal_budget.hours_empty")}
        </p>
      );
    if (error) return <LoadErrorRow title={t("portal_budget.failed_hours")} onRetry={reload} />;
    return <PortalListLoader />;
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-md-semibold text-primary">{t("portal_budget.hours_title")}</h2>
      {renderContent()}
    </section>
  );
}
