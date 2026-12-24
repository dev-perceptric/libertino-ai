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
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail } from "@plane/types";
// components
import { useNumbers } from "@/components/budgets/helper";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import { useDealMoney } from "../helper";

const dealService = new DealService();

const USUAL_MONTHS = "12";
const MOST_MONTHS = 120;

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  isOpen: boolean;
  onSaved: (deal: TDealDetail) => void;
  onClose: () => void;
};

function RetainerForm(props: Omit<Props, "isOpen">) {
  const { workspaceSlug, deal, onSaved, onClose } = props;
  // hooks
  const { read, edit } = useNumbers();
  const formatMoney = useDealMoney();
  const { t } = useTranslation();
  // derived values
  const isRetainer = deal.kind === "retainer";
  const isFromServices = deal.value_comes_from === "services";
  // states
  const [typed, setTyped] = useState(isRetainer && !isFromServices ? edit(deal.amount ?? "") : "");
  const [months, setMonths] = useState(isRetainer && deal.months ? String(deal.months) : USUAL_MONTHS);
  const [hasNoEnd, setHasNoEnd] = useState(isRetainer && deal.months === null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  // The services say what a month costs, so there's nothing to type
  const amount = isFromServices ? (deal.amount ?? undefined) : read(typed);
  const count = Number(months);
  const isCount = Number.isInteger(count) && count >= 1 && count <= MOST_MONTHS;

  const getPreview = (): string => {
    if (!amount) return "";
    const money = formatMoney(amount, deal.currency);
    if (hasNoEnd) return t("deals.value.a_month_open", { amount: money });
    return isCount ? t("deals.retainer.preview", { amount: money, months: count }) : "";
  };

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!isFromServices && typed.trim() && amount === undefined) {
      setErrors({ amount: t("budgets.line.invalid_number") });
      return;
    }
    if (!hasNoEnd && !isCount) {
      setErrors({ months: t("deals.retainer.months_invalid", { most: MOST_MONTHS }) });
      return;
    }
    setIsSaving(true);
    try {
      onSaved(
        await dealService.setKind(workspaceSlug, deal.id, {
          kind: "retainer",
          months: hasNoEnd ? null : count,
          ...(!isFromServices && amount ? { amount } : {}),
        })
      );
      onClose();
    } catch (error) {
      const { field, error: message } = error as TAnswerError;
      setErrors({
        [field === "months" || field === "amount" ? field : "all"]: message ?? t("client_portal.common.try_again"),
      });
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(isRetainer ? "deals.retainer.change_title" : "deals.retainer.action")}</DialogTitle>
            <DialogDescription>{t("deals.retainer.description")}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5">
            {errors.all && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {errors.all}
              </p>
            )}
            {isFromServices ? (
              <p className="text-body-sm-regular text-secondary">
                {t("deals.retainer.from_services", { amount: formatMoney(deal.amount ?? "0", deal.currency) })}
              </p>
            ) : (
              <InputField
                size="lg"
                orientation="vertical"
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                label={t("deals.retainer.amount", { currency: deal.currency })}
                value={typed}
                error={errors.amount}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setErrors({});
                }}
              />
            )}
            <div className="flex flex-col gap-3">
              <InputField
                size="lg"
                orientation="vertical"
                name="months"
                inputMode="numeric"
                autoComplete="off"
                label={t("deals.retainer.months")}
                disabled={hasNoEnd}
                value={hasNoEnd ? "" : months}
                error={errors.months}
                onChange={(e) => {
                  setMonths(e.target.value);
                  setErrors({});
                }}
              />
              <CheckboxField
                size="lg"
                label={t("deals.retainer.no_end")}
                checked={hasNoEnd}
                onCheckedChange={(checked) => setHasNoEnd(checked)}
              />
            </div>
            <p aria-live="polite" className="min-h-5 text-body-sm-medium text-primary">
              {getPreview()}
            </p>
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t(isRetainer ? "client_portal.common.save" : "deals.retainer.action")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

/** Work the client pays for every month, for some months or with an open end. */
export function RetainerDialog(props: Props) {
  const { isOpen, onClose, ...form } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <RetainerForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
