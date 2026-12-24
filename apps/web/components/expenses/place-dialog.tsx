/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPlacedExpenses } from "@plane/types";
import { sortBy } from "lodash-es";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useBudgets, usePickedBudget } from "@/hooks/use-budgets";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { ExpenseService } from "@/services/expense.service";

const expenseService = new ExpenseService();

/** The most the server takes at once */
const MAX_PLACED = 200;

type Props = {
  workspaceSlug: string;
  expenseIds: string[];
  /** When they're all for one client, that client's budgets come first. */
  clientId?: string;
  /** What couldn't go, with why */
  onPlaced: (refused: TPlacedExpenses["refused"]) => void;
  onClose: () => void;
};

const PlaceForm = observer(function PlaceForm(props: Props) {
  const { workspaceSlug, expenseIds, clientId, onPlaced, onClose } = props;
  // states
  const [budgetId, setBudgetId] = useState<string | null>(null);
  const [lineId, setLineId] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data } = useBudgets(workspaceSlug);
  const { data: budget } = usePickedBudget(workspaceSlug, budgetId);
  const reload = useReloadTime();
  const { t } = useTranslation();
  // derived values
  const budgets = sortBy(data?.budgets.filter(({ state }) => state === "active") ?? [], [
    ({ client_id }) => client_id !== clientId,
    ({ client_name }) => client_name.toLowerCase(),
  ]);
  const lines = (budget?.lines ?? []).filter(({ billing, is_closed }) => billing === "cost" && !is_closed);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!budgetId) {
      setError(t("expenses.place.pick"));
      return;
    }
    setIsSaving(true);
    const refused: TPlacedExpenses["refused"] = [];
    let placed = 0;
    try {
      for (let start = 0; start < expenseIds.length; start += MAX_PLACED) {
        // One after another, so a problem with the connection stops it
        // eslint-disable-next-line no-await-in-loop
        const answer = await expenseService.place(workspaceSlug, {
          expense_ids: expenseIds.slice(start, start + MAX_PLACED),
          budget_id: budgetId,
          ...(lineId && { service_id: lineId }),
        });
        placed += answer.placed.length;
        refused.push(...answer.refused);
      }
      if (placed)
        setToast({
          type: "success",
          title: t("expenses.place.done", { count: placed, budget: budget?.name ?? "" }),
        });
      onPlaced(refused);
      onClose();
    } catch (placeError) {
      showTimeError(t("budgets.failed"), placeError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
    void reload();
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("expenses.place.title", { count: expenseIds.length })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 [&_.min-w-72]:min-w-0">
            <SelectField
              size="lg"
              label={t("budgets.list.name")}
              placeholder={t("expenses.place.pick")}
              options={budgets.map(({ id, name, client_name }) => ({
                value: id,
                label: name,
                description: client_name,
              }))}
              value={budgetId}
              error={error}
              onValueChange={(id) => {
                setBudgetId(id);
                setLineId(null);
                setError(undefined);
              }}
            />
            {lines.length > 1 ? (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                placeholder={t("expenses.lines.none")}
                options={lines.map(({ id, name }) => ({ value: id, label: name }))}
                value={lineId}
                onValueChange={setLineId}
              />
            ) : (
              <p className="text-body-xs-regular text-tertiary">{t("expenses.place.by_itself")}</p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("expenses.place.action")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** Puts expenses that waited for a budget on one. */
export function PlaceDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <PlaceForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
