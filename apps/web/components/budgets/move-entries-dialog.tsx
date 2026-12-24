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
import type { TBudgetDetail } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudgetReader, useBudgets, usePickedBudget } from "@/hooks/use-budgets";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { BudgetService } from "@/services/budget.service";
import type { TRequestError } from "@/services/read-answer";

const budgetService = new BudgetService();

/** The most the server moves at once */
const MAX_MOVED = 500;

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  /** What moves: entries of time, or expenses. */
  kind: "time" | "expenses";
  ids: string[];
  onMoved: () => void;
  onClose: () => void;
};

const MoveForm = observer(function MoveForm(props: Props) {
  const { workspaceSlug, budget, kind, ids, onMoved, onClose } = props;
  // states
  const [targetId, setTargetId] = useState(budget.id);
  const [pickedLine, setPickedLine] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const reader = useBudgetReader();
  const reload = useReloadTime();
  const { data } = useBudgets(workspaceSlug);
  const isElsewhere = targetId !== budget.id;
  const { data: other } = usePickedBudget(workspaceSlug, isElsewhere ? targetId : null);
  const { t } = useTranslation();
  // derived values
  const target = isElsewhere ? other : budget;
  const lines = target?.lines.filter(({ is_closed }) => !is_closed);
  // Expenses belong on a line for costs, so the only one there is picked already
  const fitting = kind === "expenses" ? lines?.filter(({ billing }) => billing === "cost") : lines;
  const lineId = pickedLine ?? (fitting?.length === 1 ? fitting[0].id : null);
  const line = lines?.find(({ id }) => id === lineId);
  const budgets = (data?.budgets ?? []).filter(
    ({ id, can_edit, state, client_id, currency }) =>
      id !== budget.id &&
      can_edit &&
      state === "active" &&
      client_id === budget.client_id &&
      currency === budget.currency
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!line || !target) {
      setError(t("budgets.time.pick_line"));
      return;
    }
    setIsSaving(true);
    try {
      for (let start = 0; start < ids.length; start += MAX_MOVED) {
        const part = ids.slice(start, start + MAX_MOVED);
        const payload = {
          service_id: line.id,
          entry_ids: kind === "time" ? part : [],
          expense_ids: kind === "expenses" ? part : [],
        };
        // One after another, and it stops at the first that fails
        // eslint-disable-next-line no-await-in-loop
        await budgetService.moveEntries(workspaceSlug, budget.id, payload, reader);
      }
      setToast({
        type: "success",
        title: t("budget_actions.moved", { name: line.name }),
        actionItems: isElsewhere
          ? [
              {
                label: t("budgets.wizard.open_budget"),
                onClick: () => router.push(`/${workspaceSlug}/budgets/${target.id}/?tab=${kind}`),
              },
            ]
          : undefined,
      });
      onMoved();
      onClose();
    } catch (moveError) {
      const { field, error: message } = moveError as TRequestError;
      if (message && field === "service_id") setError(message);
      else showTimeError(t("budget_actions.move_failed"), moveError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
    void reload();
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>
              {t(kind === "time" ? "budget_actions.move_entries.title" : "budget_actions.move_entries.title_expenses", {
                count: ids.length,
              })}
            </DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 [&_.min-w-72]:min-w-0">
            <SelectField
              size="lg"
              label={t("budgets.list.name")}
              options={[
                { value: budget.id, label: t("budget_actions.move_entries.this_budget", { name: budget.name }) },
                ...budgets.map(({ id, name, number }) => ({ value: id, label: name, description: number })),
              ]}
              value={targetId}
              onValueChange={(id) => {
                if (!id) return;
                setTargetId(id);
                setPickedLine(null);
                setError(undefined);
              }}
            />
            {lines?.length === 0 ? (
              <p className="text-body-sm-regular text-secondary">{t("budget_actions.move_entries.no_lines")}</p>
            ) : (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                placeholder={t("budgets.time.pick_line")}
                options={(lines ?? []).map(({ id, name, billing }) => ({
                  value: id,
                  label: name,
                  description: t(`budgets.billing.${billing}`),
                }))}
                value={lineId}
                error={error}
                onValueChange={(id) => {
                  setPickedLine(id);
                  setError(undefined);
                }}
              />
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
          label={t("budget_actions.move_action")}
          loading={isSaving}
          disabled={!lines?.length}
        />
      </DialogActions>
    </form>
  );
});

/** Moves time or expenses to another line, of this budget or of another one for the same client. */
export function MoveEntriesDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <MoveForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
