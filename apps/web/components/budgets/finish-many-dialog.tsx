/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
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
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TFinishedBudgets } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useReloadTime } from "@/hooks/use-time-tracking";
// services
import { BudgetService } from "@/services/budget.service";

const budgetService = new BudgetService();

/** The most budgets the server finishes at once */
const MAX_FINISHED = 100;

type Props = {
  workspaceSlug: string;
  /** With their names, for the ones that couldn't be finished */
  budgets: { id: string; name: string }[];
  isOpen: boolean;
  /** Called once the server answered, with the budgets that are still open. */
  onFinished: (left: string[]) => void;
  onClose: () => void;
};

/** Finishes several budgets today, and says which ones couldn't be finished and why. */
export function FinishManyDialog(props: Props) {
  const { workspaceSlug, budgets, isOpen, onFinished, onClose } = props;
  // states
  const [result, setResult] = useState<TFinishedBudgets | undefined>();
  const [names, setNames] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const reload = useReloadTime();
  const { t } = useTranslation();
  // derived values
  const refused = result?.refused ?? [];
  const finished = result?.finished.length ?? 0;

  const handleFinish = async () => {
    setNames(Object.fromEntries(budgets.map(({ id, name }) => [id, name])));
    setIsSaving(true);
    const total: TFinishedBudgets = { finished: [], refused: [] };
    try {
      for (let start = 0; start < budgets.length; start += MAX_FINISHED) {
        const ids = budgets.slice(start, start + MAX_FINISHED).map(({ id }) => id);
        // One after another, so a problem with the connection stops it
        // eslint-disable-next-line no-await-in-loop
        const answer = await budgetService.finishBudgets(workspaceSlug, ids);
        total.finished.push(...answer.finished);
        total.refused.push(...answer.refused);
      }
      // With nothing to read, a message is enough
      if (total.refused.length) setResult(total);
      else {
        setToast({ type: "success", title: t("budget_actions.many.done", { count: total.finished.length }) });
        onClose();
      }
      onFinished(total.refused.map(({ id }) => id));
    } catch (error) {
      showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
    }
    setIsSaving(false);
    void reload();
  };

  /** A reason from another part of the app may have no words here. */
  const getReason = ({ text_key: key, count }: TFinishedBudgets["refused"][number]["reasons"][number]) => {
    const text = t(key, { count: count ?? 0 });
    return text === key ? t("budget_actions.refused.other") : text;
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isSaving) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setResult(undefined);
      }}
    >
      <DialogContent size="sm">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>
                {result
                  ? t("budget_actions.many.done", { count: finished })
                  : t("budget_actions.many.title", { count: budgets.length || Object.keys(names).length })}
              </DialogTitle>
            </DialogHeading>
          </DialogHeader>
          <DialogBody tabIndex={0}>
            <div role="status" className="flex flex-col gap-3">
              {!result && <p className="text-body-sm-regular text-secondary">{t("budget_actions.many.about")}</p>}
              {result && !finished && (
                <p className="text-body-sm-regular text-secondary">{t("budget_actions.many.none")}</p>
              )}
              {refused.length > 0 && (
                <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
                  {refused.map(({ id, name, reasons }) => (
                    <li key={id} className="flex flex-col gap-0.5 px-4 py-3">
                      <Link
                        href={`/${workspaceSlug}/budgets/${id}/`}
                        className="rounded-sm text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
                      >
                        {name ?? names[id]}
                      </Link>
                      {[...new Set(reasons.map(getReason))].map((reason) => (
                        <span key={reason} className="text-body-xs-regular text-secondary">
                          {reason}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          {result ? (
            <Button variant="primary" size="md" stretch="auto" label={t("dashboards.done")} onClick={onClose} />
          ) : (
            <>
              <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
              <Button
                variant="primary"
                size="md"
                stretch="auto"
                label={t("budget_actions.many.action")}
                loading={isSaving}
                onClick={() => void handleFinish()}
              />
            </>
          )}
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
