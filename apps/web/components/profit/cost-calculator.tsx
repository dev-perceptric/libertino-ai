/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useImperativeHandle, useState } from "react";
import type { Ref } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TSalaryPer } from "@plane/utils";
import { getHourlyCost } from "@plane/utils";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
// helpers
import { getDigits } from "@/helpers/currency.helper";

const PERIODS: TSalaryPer[] = ["year", "month"];

export type TCostCalculatorHandle = {
  /** What it comes to, or undefined when something is missing */
  getResult: () => string | undefined;
};

type Props = {
  ref?: Ref<TCostCalculatorHandle>;
  currency: string;
  /** In a usual week */
  weeklyHours: number;
  /** An amount for the server, such as "28.85" */
  onUse: (amount: string) => void;
};

/** What an hour costs, worked out from a salary. The salary stays in this window. */
export function CostCalculator(props: Props) {
  const { ref, currency, weeklyHours, onUse } = props;
  // hooks
  const { read, edit } = useNumbers();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // states
  const [pay, setPay] = useState("");
  const [per, setPer] = useState<TSalaryPer>("year");
  const [hours, setHours] = useState(() => edit(weeklyHours ? String(weeklyHours) : null));
  // derived values
  const cost = getHourlyCost({
    pay: Number(read(pay)),
    per,
    weeklyHours: Number(read(hours)),
    digits: getDigits(currency),
  });

  useImperativeHandle(ref, () => ({ getResult: () => (cost === undefined ? undefined : String(cost)) }));

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-layer-1 p-4 [&_.min-w-72]:min-w-0">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <InputField
          size="md"
          orientation="vertical"
          name="pay"
          inputMode="decimal"
          autoComplete="off"
          label={t("profit.costs.pay", { currency })}
          value={pay}
          onChange={(e) => setPay(e.target.value)}
        />
        <SelectField<TSalaryPer>
          size="md"
          label={t("profit.costs.per")}
          options={PERIODS.map((value) => ({ value, label: t(`profit.costs.${value}`) }))}
          value={per}
          onValueChange={(value) => value && setPer(value)}
        />
        <InputField
          size="md"
          orientation="vertical"
          name="weekly_hours"
          inputMode="decimal"
          autoComplete="off"
          label={t("profit.costs.weekly_hours")}
          value={hours}
          onChange={(e) => setHours(e.target.value)}
        />
      </div>
      <div aria-live="polite">
        {cost !== undefined && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("profit.costs.use", { amount: formatMoney(cost, currency) })}
            onClick={() => onUse(String(cost))}
          />
        )}
      </div>
      <p className="text-caption-md-regular text-tertiary">{t("profit.costs.work_out_about")}</p>
    </div>
  );
}
