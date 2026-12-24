/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TDealDetail } from "@plane/types";
// components
import { LineQuestionDialog } from "@/components/budgets/lines/line-question";
import { LinesTable } from "@/components/budgets/lines/lines-table";
import { useBudgetChanges } from "@/components/budgets/use-budget-changes";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PlanList } from "@/components/planned-invoices/plan-list";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudget } from "@/hooks/use-budgets";
import { useReloadDeals } from "@/hooks/use-deals";

type Props = { workspaceSlug: string; deal: TDealDetail; canChange: boolean };

/** What the client would buy, on the same lines a budget has. */
export const ServicesTab = observer(function ServicesTab(props: Props) {
  const { workspaceSlug, deal, canChange } = props;
  // hooks
  const { data: budget, error, mutate, reader, show } = useBudget(workspaceSlug, deal.budget_id);
  const reloadDeals = useReloadDeals();
  const router = useAppRouter();
  const { t } = useTranslation();
  // The value of the deal follows its lines
  const handleShow = (data: TBudgetDetail): void => {
    show(data);
    void reloadDeals();
  };
  const changes = useBudgetChanges(workspaceSlug, deal.budget_id, reader, handleShow, budget);

  if (deal.state === "won")
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-body-sm-regular text-secondary">{t("deals.services.won")}</p>
        {deal.budget_can_open && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("deals.services.open_budget")}
            onClick={() => router.push(`/${workspaceSlug}/budgets/${deal.budget_id}/`)}
          />
        )}
      </div>
    );
  if (!budget) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;

  const canEdit = canChange && deal.state === "open" && budget.can_edit;
  const isEmpty = !budget.lines.length && !budget.sections.length;
  if (isEmpty && !canEdit) return <p className="text-body-sm-regular text-tertiary">{t("deals.services.none")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {isEmpty && (
        <div className="flex flex-col gap-0.5">
          <h2 className="text-body-sm-semibold text-primary">{t("deals.services.empty_title")}</h2>
          <p className="text-body-sm-regular text-secondary">{t("deals.services.empty_description")}</p>
        </div>
      )}
      <LinesTable workspaceSlug={workspaceSlug} budget={{ ...budget, can_edit: canEdit }} changes={changes} />
      {/* A fee that comes back has no parts */}
      {budget.kind !== "retainer" && (
        <PlanList workspaceSlug={workspaceSlug} budget={budget} canEdit={canEdit} canInvoice={false} />
      )}
      <LineQuestionDialog question={changes.question} currency={budget.currency} />
    </div>
  );
});
