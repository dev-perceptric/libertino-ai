/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceProblem } from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";

/**
 * Asks before more is billed than was agreed. `ask` says whether to go on, and `dialog` has to be on the page.
 */
export const useOverAgreed = (): {
  ask: (problem: TInvoiceProblem, currency: string) => Promise<boolean>;
  dialog: ReactNode;
} => {
  // refs
  const answerRef = useRef<((goesOn: boolean) => void) | undefined>(undefined);
  // states
  const [amount, setAmount] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();

  const answer = (goesOn: boolean) => {
    setIsOpen(false);
    answerRef.current?.(goesOn);
    answerRef.current = undefined;
  };

  return {
    ask: (problem, currency) => {
      setAmount(formatMoney(problem.over ?? "0", currency));
      setIsOpen(true);
      return new Promise((resolve) => {
        answerRef.current = resolve;
      });
    },
    dialog: (
      <ConfirmDialog
        isOpen={isOpen}
        variant="warning"
        title={t("invoices.over_agreed.title")}
        content={t("invoices.over_agreed.description", { amount })}
        primaryButtonText={{ loading: t("invoices.over_agreed.confirm"), default: t("invoices.over_agreed.confirm") }}
        secondaryButtonText={t("invoices.over_agreed.cancel")}
        isSubmitting={false}
        handleClose={() => answer(false)}
        handleSubmit={() => answer(true)}
      />
    ),
  };
};
