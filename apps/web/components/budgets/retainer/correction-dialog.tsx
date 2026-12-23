/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useNumbers } from "../helper";
import type { TBudgetChanges } from "../use-budget-changes";
import { usePeriodName } from "./helper";

const budgetService = new BudgetService();

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  line: TBudgetLine;
  changes: TBudgetChanges;
  onClose: () => void;
};

function CorrectionForm(props: Props) {
  const { workspaceSlug, budget, changes, onClose } = props;
  // The line and its month as they were when this opened
  const [line] = useState(props.line);
  const [period] = useState(budget.period);
  // hooks
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  // states
  const [hours, setHours] = useState(() => {
    const minutes = line.month?.correction?.minutes ?? line.month?.rolled_minutes ?? 0;
    const text = edit((Math.abs(minutes) / 60).toFixed(2)) || "0";
    return minutes < 0 ? `-${text}` : text;
  });
  const [note, setNote] = useState(line.month?.correction?.note ?? "");
  const [errors, setErrors] = useState<{ hours?: string; note?: string }>({});
  const [busy, setBusy] = useState<"save" | "remove" | undefined>();
  if (!period || !line.month) return null;
  // derived values
  const where = { periodId: period.id, lineId: line.id };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // Some languages write a minus sign of their own
    const typed = hours.trim().replace("−", "-");
    const isLess = typed.startsWith("-");
    const amount = read(isLess ? typed.slice(1) : typed);
    if (amount === undefined || !note.trim()) {
      setErrors({
        hours: amount === undefined ? t("budgets.line.invalid_number") : undefined,
        note: note.trim() ? undefined : t("retainers.correction.note_required"),
      });
      return;
    }
    const minutes = Math.round(Number(amount) * 60) * (isLess ? -1 : 1);
    setBusy("save");
    const saved = await changes.run((params) =>
      budgetService.correctHours(workspaceSlug, budget.id, { ...where, minutes, note: note.trim() }, params)
    );
    setBusy(undefined);
    if (saved) onClose();
  };

  const handleRemove = async () => {
    setBusy("remove");
    const saved = await changes.run((params) =>
      budgetService.removeCorrection(workspaceSlug, budget.id, where, params)
    );
    setBusy(undefined);
    if (saved) onClose();
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>
              {t("retainers.correction.title", { period: getPeriodName(period, budget.every, true) })}
            </DialogTitle>
            <DialogDescription>{line.name}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <p className="text-body-sm-regular text-secondary">
              {t("retainers.correction.worked_out", { hours: formatDuration(line.month.worked_out_minutes) })}
            </p>
            <InputField
              size="lg"
              orientation="vertical"
              name="hours"
              autoComplete="off"
              label={t("retainers.correction.hours")}
              hint={t("retainers.correction.hours_hint")}
              value={hours}
              error={errors.hours}
              onChange={(e) => {
                setHours(e.target.value);
                setErrors({ ...errors, hours: undefined });
              }}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="note"
              autoComplete="off"
              required
              label={t("retainers.correction.note")}
              maxLength={500}
              value={note}
              error={errors.note}
              onChange={(e) => {
                setNote(e.target.value);
                setErrors({ ...errors, note: undefined });
              }}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        {line.month.correction && (
          <span className="me-auto">
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("retainers.correction.remove")}
              loading={busy === "remove"}
              disabled={busy === "save"}
              onClick={() => void handleRemove()}
            />
          </span>
        )}
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("budgets.save")}
          loading={busy === "save"}
          disabled={busy === "remove"}
        />
      </DialogActions>
    </form>
  );
}

/** The hours a line carries into a month, set by hand, with a reason others can read. */
export function CorrectionDialog(props: Omit<Props, "line"> & { line: TBudgetLine | undefined }) {
  const { line, ...rest } = props;

  return (
    <Dialog
      open={Boolean(line)}
      onOpenChange={(open) => {
        if (!open) rest.onClose();
      }}
    >
      <DialogContent size="sm">{line && <CorrectionForm key={line.id} {...rest} line={line} />}</DialogContent>
    </Dialog>
  );
}
