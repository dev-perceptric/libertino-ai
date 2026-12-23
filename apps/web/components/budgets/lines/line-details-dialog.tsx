/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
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
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine, TBudgetLinePayload } from "@plane/types";
// hooks
import { useKindsOfWork } from "@/hooks/use-budgets";
// local imports
import { useMoney } from "../helper";
import { WhenUsedUpField } from "../limits";
import type { THoursRules } from "../retainer/hours-rules";
import { HoursRules } from "../retainer/hours-rules";
import type { TBudgetChanges } from "../use-budget-changes";

const NO_KIND = "none";

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  line: TBudgetLine;
  changes: TBudgetChanges;
  onClose: () => void;
};

function LineDetails(props: Props) {
  const { workspaceSlug, budget, changes, onClose } = props;
  // The line as it was when this opened
  const [line] = useState(props.line);
  const [text, setText] = useState(line.text);
  const [kindId, setKindId] = useState(line.kind_id);
  const [hasCeiling, setHasCeiling] = useState(line.has_ceiling);
  const [whenUsedUp, setWhenUsedUp] = useState(line.when_used_up);
  // What was agreed for the next months, when that's something else already
  const [initialRules] = useState<THoursRules>({
    unused: (line.upcoming ?? line).unused ?? "end",
    unused_lasts: (line.upcoming ?? line).unused_lasts ?? null,
    extra: (line.upcoming ?? line).extra ?? "given_away",
  });
  const [rules, setRules] = useState(initialRules);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data } = useKindsOfWork(workspaceSlug);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  // derived values
  const kinds = (data?.kinds ?? []).filter((kind) => !kind.is_archived || kind.id === line.kind_id);
  const isRetainer = budget.kind === "retainer";
  const canHaveCeiling = !isRetainer && line.billing === "hours" && line.quantity !== null && Boolean(line.total);
  // Without a number of hours, a line never runs out
  const canRunOut = line.planned_minutes !== null && line.billing !== "cost";
  const getKindName = (id: string | null) => kinds.find((kind) => kind.id === id)?.name ?? t("budgets.line.no_kind");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const change: Partial<TBudgetLinePayload> = {
      ...(text.trim() !== line.text && { text: text.trim() }),
      ...(kindId !== line.kind_id && { kind_id: kindId }),
      ...(hasCeiling !== line.has_ceiling && { has_ceiling: hasCeiling }),
      ...(whenUsedUp !== line.when_used_up && { when_used_up: whenUsedUp }),
      ...((rules.unused !== initialRules.unused || rules.unused_lasts !== initialRules.unused_lasts) && {
        unused: rules.unused,
        unused_lasts: rules.unused_lasts,
      }),
      ...(rules.extra !== initialRules.extra && { extra: rules.extra }),
    };
    if (Object.keys(change).length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    const result = await changes.saveLine(line, change, (row) =>
      [
        "text" in change && row.text,
        "kind_id" in change && getKindName(row.kind_id),
        "has_ceiling" in change && row.has_ceiling && t("budgets.line.has_ceiling"),
        "when_used_up" in change && t(`budget_limits.when.${row.when_used_up}`),
        "unused" in change && row.unused && t(`retainers.rules.${row.unused}`),
        "extra" in change && row.extra && t(`retainers.rules.${row.extra}`, { every: budget.every }),
      ]
        .filter(Boolean)
        .join(", ")
    );
    setIsSaving(false);
    if (result === "saved" || result === "dropped") onClose();
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{line.name}</DialogTitle>
            <DialogDescription>{budget.name}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <TextAreaField
              size="lg"
              autoResize
              maxRows={8}
              label={t("budgets.line.description")}
              placeholder={t("budgets.line.description_placeholder")}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <SelectField
              size="lg"
              label={t("budgets.line.kind")}
              options={[
                { value: NO_KIND, label: t("budgets.line.no_kind") },
                ...kinds.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              value={kindId ?? NO_KIND}
              onValueChange={(value) => setKindId(!value || value === NO_KIND ? null : value)}
            />
            {canHaveCeiling && (
              <CheckboxField
                size="lg"
                name="has_ceiling"
                label={t("budgets.line.ceiling")}
                description={t("budgets.line.ceiling_description", {
                  total: formatMoney(line.total ?? 0, budget.currency),
                })}
                checked={hasCeiling}
                onCheckedChange={setHasCeiling}
              />
            )}
            {canRunOut && <WhenUsedUpField value={whenUsedUp} onChange={setWhenUsedUp} />}
            {budget.every && line.billing === "hours" && (
              <HoursRules
                every={budget.every}
                rules={rules}
                onChange={(next) => setRules((current) => ({ ...current, ...next }))}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={t("budgets.save")} loading={isSaving} />
      </DialogActions>
    </form>
  );
}

/** What doesn't fit in the table: a description, the kind of work, a ceiling, and what happens when hours run out. */
export function LineDetailsDialog(props: Omit<Props, "line"> & { line: TBudgetLine | undefined }) {
  const { line, ...rest } = props;

  return (
    <Dialog
      open={Boolean(line)}
      onOpenChange={(open) => {
        if (!open) rest.onClose();
      }}
    >
      <DialogContent size="sm">{line && <LineDetails key={line.id} {...rest} line={line} />}</DialogContent>
    </Dialog>
  );
}
