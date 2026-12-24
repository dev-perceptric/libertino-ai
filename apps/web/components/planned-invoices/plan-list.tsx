/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine, TPlanPart, TPlanPartState } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { today } from "@/components/time-tracking/helper";
// hooks
import { plannedInvoicesService, usePaymentPlan } from "@/hooks/use-planned-invoices";
// local imports
import { MakeDraftButton } from "./make-draft-button";
import { PlanDialog } from "./plan-dialog";
import { isBilled } from "./plan-parts";

const VARIANTS: Record<TPlanPartState, BadgeProps["variant"]> = {
  waiting: "neutral",
  ready: "warning",
  drafted: "neutral",
  sent: "info",
  paid: "success",
};

type Props = {
  workspaceSlug: string;
  budget: Pick<TBudgetDetail, "id" | "project_id" | "lines">;
  canEdit: boolean;
  /** Before a deal is won there's nothing to invoice */
  canInvoice: boolean;
};

function LinePlan({ workspaceSlug, budget, line, canEdit, canInvoice }: Props & { line: TBudgetLine }) {
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { data: plan, error, mutate } = usePaymentPlan(workspaceSlug, budget.id, line);
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  if (!plan) return error ? <PortalLoadError onRetry={() => void mutate()} /> : null;
  const { currency, price, adds_up, parts } = plan;

  const getMoment = ({ when, on, milestone }: TPlanPart): string => {
    if (when === "date" && on) return t("planned_invoices.plan.on", { date: formatDay(on) });
    if (when === "milestone")
      return milestone
        ? t("planned_invoices.plan.after", { milestone: milestone.name })
        : t("planned_invoices.plan.pick_milestone");
    return t("planned_invoices.plan.click");
  };

  const renderPart = (part: TPlanPart, index: number) => {
    const { id, text, amount, state, invoice } = part;
    return (
      <li key={id ?? index} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <span className="flex min-w-40 flex-1 flex-col gap-0.5">
          <span className="text-body-xs-medium break-words text-primary">{text}</span>
          <span className="text-caption-md-regular break-words text-tertiary">{getMoment(part)}</span>
        </span>
        {canInvoice && state && (
          <Badge variant={VARIANTS[state]} size="sm" label={t(`planned_invoices.plan.states.${state}`)} />
        )}
        <span className="text-body-xs-medium text-primary tabular-nums">{formatMoney(amount, currency)}</span>
        {invoice && (
          <Link
            href={`/${workspaceSlug}/invoices/${invoice.id}/`}
            className="rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {invoice.number || t("invoices.state.draft")}
          </Link>
        )}
        {canInvoice && id && adds_up && !isBilled(part) && (
          <MakeDraftButton
            workspaceSlug={workspaceSlug}
            label={t("planned_invoices.plan.make")}
            fullLabel={t("planned_invoices.plan.make_for", { name: text })}
            make={() => plannedInvoicesService.draftPart(workspaceSlug, budget.id, id, today())}
          />
        )}
      </li>
    );
  };

  const dialog = (
    <PlanDialog
      workspaceSlug={workspaceSlug}
      budget={budget}
      line={isOpen ? line : undefined}
      onClose={() => setIsOpen(false)}
    />
  );
  if (!parts.length)
    return (
      canEdit &&
      canInvoice && (
        <section className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-subtle p-4">
          <h2 className="min-w-0 text-body-sm-medium break-words text-primary">
            {t("planned_invoices.plan.title", { name: line.name })}
          </h2>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("planned_invoices.plan.action")}
            aria-label={t("planned_invoices.plan.action_for", { name: line.name })}
            onClick={() => setIsOpen(true)}
          />
          {dialog}
        </section>
      )
    );

  const sum = parts.reduce((total, { amount }) => total + Number(amount), 0);
  return (
    <section className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-body-md-semibold break-words text-primary">
          {t("planned_invoices.plan.title", { name: line.name })}
        </h2>
        {canEdit && adds_up && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("planned_invoices.plan.change")}
            onClick={() => setIsOpen(true)}
          />
        )}
      </div>
      {!adds_up && (
        <Banner
          placement="inline"
          variant="warning"
          title={t("planned_invoices.plan.does_not_fit", {
            price: formatMoney(price, currency),
            sum: formatMoney(sum, currency),
          })}
          actions={
            canEdit && (
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                label={t("planned_invoices.plan.fix")}
                onClick={() => setIsOpen(true)}
              />
            )
          }
        />
      )}
      <ol className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">{parts.map(renderPart)}</ol>
      {dialog}
    </section>
  );
}

/** The payment plans of a budget: what gets invoiced when. Without one there's a button to make it, for who may. */
export function PlanList(props: Props) {
  const lines = props.budget.lines.filter(canHavePlan);

  return lines.map((line) => <LinePlan key={line.id} {...props} line={line} />);
}

/** A price that's agreed up front can be split. */
export const canHavePlan = ({ billing, total }: Pick<TBudgetLine, "billing" | "total">): boolean =>
  billing === "fixed" && Number(total) > 0;
