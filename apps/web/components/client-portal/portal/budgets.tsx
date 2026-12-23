/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { PieOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TPortalBudget } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { PageHead } from "@/components/core/page-title";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { PortalBudgetRow } from "./budget-card";
import { PortalBudgetPage } from "./budget-page";
import { portalService, usePortal } from "./context";
import { PortalHeader } from "./header";
import { PortalListLoader } from "./load-states";

const BUDGETS_PER_PAGE = 20;

function BudgetList(props: { title?: string; budgets: TPortalBudget[] }) {
  const { title, budgets } = props;
  if (budgets.length === 0) return null;
  return (
    <section className="flex w-full flex-col gap-2">
      {title && <h2 className="text-body-sm-semibold text-tertiary">{title}</h2>}
      <ul className="flex flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
        {budgets.map((budget) => (
          <PortalBudgetRow key={budget.id} budget={budget} />
        ))}
      </ul>
    </section>
  );
}

/** The budgets the team shares with this client. With one, it opens right away. */
export function PortalBudgets() {
  // hooks
  const { slug, portal, preview } = usePortal();
  const { t } = useTranslation();
  const { list, error, isLoadingMore, loadMore, reload } = usePagedList(
    `PORTAL_BUDGETS_${slug}_${preview ?? ""}`,
    (offset, limit) => portalService.budgets(slug, offset, limit, preview),
    { pageSize: BUDGETS_PER_PAGE }
  );

  if (list?.total === 1 && list.results.length === 1)
    return <PortalBudgetPage key={list.results[0].id} budgetId={list.results[0].id} isOnly />;

  const renderContent = () => {
    if (list?.results.length)
      return (
        <div className="flex flex-col items-start gap-6">
          <BudgetList budgets={list.results.filter(({ is_finished }) => !is_finished)} />
          <BudgetList
            title={t("portal_budget.earlier")}
            budgets={list.results.filter(({ is_finished }) => is_finished)}
          />
          {list.results.length < list.total && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("portal_budget.more")}
              loading={isLoadingMore}
              onClick={loadMore}
            />
          )}
        </div>
      );
    if (list)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("portal_budget.none", { team: portal.name })}
          rootClassName="py-10"
        />
      );
    if (error) return <LoadErrorRow title={t("portal_budget.failed")} onRetry={reload} />;
    return <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={`${portal.name} - ${t("portal_budget.title_many")}`} />
      <PortalHeader icon={<PieOutline className="size-4 text-tertiary" />} label={t("portal_budget.title_many")} />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
        <div className="mx-auto w-full max-w-[750px]">{renderContent()}</div>
      </div>
    </>
  );
}
