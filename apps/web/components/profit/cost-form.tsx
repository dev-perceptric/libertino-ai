/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useImperativeHandle, useRef, useState } from "react";
import type { FormEvent, Ref } from "react";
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
import type { TCostCalculatorHandle } from "./cost-calculator";
import { CostCalculator } from "./cost-calculator";

export type TCostFormHandle = {
  /** False when something is typed that couldn't be saved. The form says why. */
  saveIfTyped: () => Promise<boolean>;
  focus: () => void;
};

type Props = {
  ref?: Ref<TCostFormHandle>;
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
  const { ref, currency, weeklyHours, cost, isFirst, onSave, onCancel } = props;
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
  // refs
  const formRef = useRef<HTMLFormElement>(null);
  const calculatorRef = useRef<TCostCalculatorHandle>(null);
  // derived values
  const isTyped = cost ? amount !== edit(cost.amount) || startsOn !== cost.starts_on : amount.trim() !== "";

  const focus = () => formRef.current?.querySelector<HTMLInputElement>('input[name="amount"]')?.focus();

  const save = async () => {
    const typed = read(amount);
    if (typed === undefined) {
      setErrors({ amount: t("profit.costs.invalid") });
      focus();
      return false;
    }
    setIsSaving(true);
    let isSaved = false;
    try {
      await onSave({ amount: typed, starts_on: startsOn });
      isSaved = true;
    } catch (error) {
      const { field, error: message } = error as TRequestError;
      if (message && (field === "amount" || field === "starts_on")) setErrors({ [field]: message });
      else showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
    }
    setIsSaving(false);
    return isSaved;
  };

  const pickWorkedOut = (value: string) => {
    setAmount(edit(value));
    setErrors({});
    setIsWorkingOut(false);
    // The button they pressed is gone now
    focus();
  };

  const saveIfTyped = async () => {
    if (isSaving) return false;
    // Worked out and never picked: it goes in the field first, so they see what they're about to save
    const workedOut = calculatorRef.current?.getResult();
    if (workedOut) {
      pickWorkedOut(workedOut);
      return false;
    }
    return !isTyped || save();
  };

  useImperativeHandle(ref, () => ({ saveIfTyped, focus }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isSaving) void save();
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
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
          ref={calculatorRef}
          currency={cost?.currency ?? currency}
          weeklyHours={weeklyHours}
          onUse={pickWorkedOut}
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
