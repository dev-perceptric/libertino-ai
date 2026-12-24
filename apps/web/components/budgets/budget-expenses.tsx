/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail } from "@plane/types";
// components
import { ExpenseDialog } from "@/components/expenses/expense-dialog";
import type { TOpenExpense } from "@/components/expenses/expense-dialog";
import { ExpenseList } from "@/components/expenses/expense-list";
// local imports
import { MoveEntriesDialog } from "./move-entries-dialog";
import { PickedBar } from "./picked-bar";

/** What was bought for this budget, or in the month of a retainer that's on screen. */
export const BudgetExpenses = observer(function BudgetExpenses(props: {
  workspaceSlug: string;
  budget: TBudgetDetail;
}) {
  const { workspaceSlug, budget } = props;
  // states
  const [open, setOpen] = useState<TOpenExpense | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  // hooks
  const { t } = useTranslation();
  // derived values
  const isActive = budget.state === "active";
  const { period } = budget;
  const filters = { budget: budget.id, ...(period && { since: period.starts_on, until: period.ends_on }) };
  const seesAll = budget.used !== undefined;
  const canMove = budget.can_edit && isActive;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 ref={headingRef} tabIndex={-1} className="text-body-md-semibold text-primary outline-none">
            {t("expenses.title")}
          </h2>
          {!seesAll && <p className="text-body-sm-regular text-tertiary">{t("expenses.list.only_yours")}</p>}
        </div>
        {isActive && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("expenses.add")}
            onClick={() => setOpen({ place: { budget_id: budget.id } })}
          />
        )}
      </div>
      <PickedBar count={selected.length} onClear={() => setSelected([])}>
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("budget_actions.move_action")}
          onClick={() => setIsMoving(true)}
        />
      </PickedBar>
      <ExpenseList
        key={JSON.stringify(filters)}
        workspaceSlug={workspaceSlug}
        filters={filters}
        isInBudget
        selection={canMove ? { selected, onChange: setSelected } : undefined}
        onOpen={(expense) => setOpen({ expense })}
        empty={<p className="text-body-sm-regular text-tertiary">{t("expenses.list.empty_tab")}</p>}
      />
      <ExpenseDialog workspaceSlug={workspaceSlug} open={open} onClose={() => setOpen(undefined)} />
      <MoveEntriesDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        kind="expenses"
        ids={selected}
        isOpen={isMoving}
        onMoved={() => {
          setSelected([]);
          // The button that opened it is gone
          headingRef.current?.focus();
        }}
        onClose={() => setIsMoving(false)}
      />
    </section>
  );
});
