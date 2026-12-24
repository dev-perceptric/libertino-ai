/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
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
import type { TBudgetDetail, TBudgetLine, TMovePreview } from "@plane/types";
// components
import { useNamesText } from "@/components/dashboards/helper";
import { showTimeError, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudgetReader, useBudgets } from "@/hooks/use-budgets";
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { NewBudgetWizard } from "./new-budget-wizard";

const budgetService = new BudgetService();

type Props = { workspaceSlug: string; budget: TBudgetDetail; line: TBudgetLine; onClose: () => void };

const MoveLineForm = observer(function MoveLineForm(props: Props & { onNew: () => void }) {
  const { workspaceSlug, budget, line, onClose, onNew } = props;
  // states
  const [targetId, setTargetId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const reader = useBudgetReader();
  const reload = useReloadTime();
  const { data } = useBudgets(workspaceSlug);
  const { data: preview, error } = useSWR(
    targetId ? `MOVE_LINE_${line.id}_${targetId}` : null,
    () => budgetService.moveLinePreview(workspaceSlug, budget.id, line.id, targetId ?? ""),
    { shouldRetryOnError: false }
  );
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getNamesText = useNamesText();
  // derived values
  const targets = data?.budgets.filter(
    (other) =>
      other.id !== budget.id &&
      other.can_edit &&
      other.state === "active" &&
      other.kind !== "retainer" &&
      other.client_id === budget.client_id &&
      other.currency === budget.currency
  );
  const target = targets?.find(({ id }) => id === targetId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setIsSaving(true);
    try {
      await budgetService.moveLine(workspaceSlug, budget.id, line.id, target.id, reader);
      setToast({
        type: "success",
        title: t("budget_actions.moved", { name: target.name }),
        actionItems: [
          {
            label: t("budgets.wizard.open_budget"),
            onClick: () => router.push(`/${workspaceSlug}/budgets/${target.id}/?tab=lines`),
          },
        ],
      });
      onClose();
    } catch (moveError) {
      showTimeError(t("budget_actions.move_failed"), moveError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
    void reload();
  };

  const getAlong = ({ entries, minutes, expenses }: TMovePreview) => {
    const hours = formatDuration(minutes);
    if (entries && expenses) return t("budget_actions.move_line.along", { entries, hours, expenses });
    if (entries) return t("budget_actions.move_line.along_entries", { count: entries, hours });
    if (expenses) return t("budget_actions.move_line.along_expenses", { count: expenses });
    return t("budget_actions.move_line.along_nothing");
  };

  const getEffects = () => {
    if (!preview || !target) return [];
    const { entries, expenses, outside_dates, unlinked_work_items, bookings, people_added, others_added } = preview;
    const project = target.project_name ?? target.name;
    return [
      (entries > 0 || expenses > 0 || !bookings) && getAlong(preview),
      bookings > 0 && t("budget_actions.move_line.bookings", { count: bookings }),
      people_added.length > 0 &&
        t("budget_actions.move_line.people_added", {
          names: getNamesText(people_added.map(({ name }) => name)),
          project,
        }),
      others_added > 0 && t("budget_actions.move_line.others_added", { count: others_added, project }),
      outside_dates > 0 && t("budget_actions.move_line.outside", { count: outside_dates, budget: target.name }),
      unlinked_work_items > 0 &&
        t("budget_actions.move_line.unlinked", { count: unlinked_work_items, budget: target.name }),
    ].filter(Boolean);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("budget_actions.move_line.title", { name: line.name })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-4 [&_.min-w-72]:min-w-0">
            {targets?.length === 0 ? (
              <p className="text-body-sm-regular text-secondary">
                {t("budget_actions.move_line.none", { client: budget.client_name, currency: budget.currency })}
              </p>
            ) : (
              <>
                <p className="text-body-sm-regular text-secondary">{t("budget_actions.move_line.about")}</p>
                <SelectField
                  size="lg"
                  label={t("budgets.list.name")}
                  placeholder={t("budget_actions.move_line.pick")}
                  options={(targets ?? []).map(({ id, name, number, project_name }) => ({
                    value: id,
                    label: name,
                    description: [number, project_name].filter(Boolean).join(" · "),
                  }))}
                  value={targetId}
                  error={(error as { error?: string } | undefined)?.error}
                  onValueChange={setTargetId}
                />
                <ul aria-live="polite" className="flex flex-col gap-1.5 text-body-sm-regular text-secondary">
                  {getEffects().map((effect) => (
                    <li key={effect || ""}>{effect}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        {targets?.length === 0 ? (
          <Button variant="primary" size="md" stretch="auto" label={t("budgets.new")} onClick={onNew} />
        ) : (
          <Button
            type="submit"
            variant="primary"
            size="md"
            stretch="auto"
            label={t("budget_actions.move_action")}
            loading={isSaving}
            disabled={!preview || Boolean(error)}
          />
        )}
      </DialogActions>
    </form>
  );
});

/** Moves a line, with everything on it, to another budget of the same client. */
export function MoveLineDialog(props: Omit<Props, "line"> & { line: TBudgetLine | undefined }) {
  const { line, ...formProps } = props;
  const { workspaceSlug, budget, onClose } = formProps;
  // What's on screen while it closes
  const [shown, setShown] = useState(line);
  if (line && line !== shown) setShown(line);
  const [isNew, setIsNew] = useState(false);

  return (
    <>
      <Dialog
        open={Boolean(line) && !isNew}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent size="sm">
          {shown && <MoveLineForm key={shown.id} {...formProps} line={shown} onNew={() => setIsNew(true)} />}
        </DialogContent>
      </Dialog>
      <NewBudgetWizard
        workspaceSlug={workspaceSlug}
        isOpen={isNew}
        clientId={budget.client_id}
        onClose={() => setIsNew(false)}
      />
    </>
  );
}
