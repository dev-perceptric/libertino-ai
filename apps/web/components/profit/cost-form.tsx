/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TPersonCost, TPersonCostPayload } from "@plane/types";
// components
import { useNumbers } from "@/components/budgets/helper";
import { parseDay, showTimeError, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// services
import type { TRequestError } from "@/services/read-answer";
// local imports
import { CostCalculator } from "./cost-calculator";

type Props = {
  currency: string;
  weeklyHours: number;
  /** The one to change. Without it, a new one is added */
  cost?: TPersonCost;
  /** The first cost of someone counts from the start, and a later one from today. */
  isFirst: boolean;
  onSave: (data: TPersonCostPayload) => Promise<void>;
  onCancel?: () => void;
};

/** What an hour costs, and from which day. */
export function CostForm(props: Props) {
  const { currency, weeklyHours, cost, isFirst, onSave, onCancel } = props;
  // hooks
  const { data: userProfile } = useUserProfile();
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
  // states
  const [amount, setAmount] = useState(() => edit(cost?.amount));
  const [startsOn, setStartsOn] = useState(() => {
    if (cost) return cost.starts_on;
    return isFirst ? null : today();
  });
  const [errors, setErrors] = useState<{ amount?: string; starts_on?: string }>({});
  const [isWorkingOut, setIsWorkingOut] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const typed = read(amount);
    if (typed === undefined) {
      setErrors({ amount: t("profit.costs.invalid") });
      return;
    }
    setIsSaving(true);
    try {
      await onSave({ amount: typed, starts_on: startsOn });
    } catch (error) {
      const { field, error: message } = error as TRequestError;
      if (message && (field === "amount" || field === "starts_on")) setErrors({ [field]: message });
      else showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
    }
    setIsSaving(false);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <InputField
          size="lg"
          orientation="vertical"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          label={t("profit.costs.amount", { currency: cost?.currency ?? currency })}
          value={amount}
          error={errors.amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setErrors({});
          }}
        />
        <fieldset className="flex min-w-0 flex-col">
          <legend className="mb-1.5 text-body-sm-medium text-primary">{t("profit.costs.starts")}</legend>
          <DateSelect
            variant="select-lg"
            className="w-full max-w-none"
            value={startsOn ? parseDay(startsOn) : null}
            onChange={(date) => {
              setStartsOn(date ? toPayloadDate(date) : null);
              setErrors({});
            }}
            weekStartsOn={userProfile?.start_of_the_week}
            placeholder={t("profit.costs.from_start")}
            icon={<CalendarOutline />}
            clearable
          />
          {errors.starts_on && (
            <p role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
              {errors.starts_on}
            </p>
          )}
        </fieldset>
      </div>
      {isWorkingOut && (
        <CostCalculator
          currency={cost?.currency ?? currency}
          weeklyHours={weeklyHours}
          onUse={(value) => {
            setAmount(edit(value));
            setErrors({});
            setIsWorkingOut(false);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={cost ? t("budgets.save") : t("profit.costs.add")}
          loading={isSaving}
        />
        {onCancel && (
          <Button variant="secondary" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onCancel} />
        )}
        <Button
          variant="ghost"
          size="md"
          stretch="auto"
          label={t("profit.costs.work_out")}
          aria-expanded={isWorkingOut}
          onClick={() => setIsWorkingOut((isOpen) => !isOpen)}
        />
      </div>
    </form>
  );
}
