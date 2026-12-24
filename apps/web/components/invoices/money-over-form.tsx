/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { useTranslation } from "@plane/i18n";
// components
import { useMoney } from "@/components/budgets/helper";
// local imports
import { DialogForm } from "./form-dialog";

type TAnswer = "refund" | "credit";

type Props = {
  clientName: string;
  amount: string;
  currency: string;
  isSaving: boolean;
  error?: string;
  onSubmit: (answer: TAnswer) => void;
  onCancel: () => void;
};

/** A credit on something that's paid already leaves money over. Asks what happens with it. */
export function MoneyOverForm(props: Props) {
  const { clientName, amount, currency, isSaving, error, onSubmit, onCancel } = props;
  // states
  const [answer, setAnswer] = useState<TAnswer>("refund");
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();

  return (
    <DialogForm
      title={t("invoices.money_over.title", { client: clientName, amount: formatMoney(amount, currency) })}
      submitLabel={t("invoices.send.action")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => onSubmit(answer)}
      onCancel={onCancel}
    >
      <RadioGroupField<TAnswer>
        name="money_over"
        size="lg"
        density="comfortable"
        label={t("invoices.money_over.question")}
        value={answer}
        onValueChange={setAnswer}
      >
        <RadioGroupFieldOption
          value="refund"
          label={t("invoices.money_over.refund")}
          description={t("invoices.money_over.refund_hint")}
        />
        <RadioGroupFieldOption
          value="credit"
          label={t("invoices.money_over.credit")}
          description={t("invoices.money_over.credit_hint")}
        />
      </RadioGroupField>
    </DialogForm>
  );
}
