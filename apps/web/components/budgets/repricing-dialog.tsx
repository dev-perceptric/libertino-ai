/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useState } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TRepricingConflict } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { useMoney } from "./helper";

type TQuestion = { budgets: TRepricingConflict["budgets"]; answer: (goesOn: boolean) => void };

const isConflict = (error: unknown): error is TRepricingConflict =>
  (error as Partial<TRepricingConflict> | undefined)?.code === "price_change";

/** For changes that can give worked hours another price: a rate, or the client of a budget. */
export const useRepricing = () => {
  const [question, setQuestion] = useState<TQuestion>();

  /** Sends the change, and once more after a yes. Answers with nothing when they'd rather leave it. */
  const send = useCallback(
    async <T,>(request: (isConfirmed: boolean) => Promise<T>): Promise<{ data: T } | undefined> => {
      try {
        return { data: await request(false) };
      } catch (error) {
        if (!isConflict(error)) throw error;
        const goesOn = await new Promise<boolean>((resolve) => {
          setQuestion({ budgets: error.budgets, answer: resolve });
        });
        setQuestion(undefined);
        return goesOn ? { data: await request(true) } : undefined;
      }
    },
    []
  );

  return { send, question };
};

/** Shows what each budget comes to before and after. What someone typed stays where it was until they answer. */
export function RepricingDialog(props: { question: TQuestion | undefined; of: "rate" | "client" }) {
  const { question, of } = props;
  // The words stay while the dialog closes
  const [last, setLast] = useState(question);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();

  useEffect(() => {
    if (question) setLast(question);
  }, [question]);

  if (!last) return null;

  return (
    <ConfirmDialog
      isOpen={Boolean(question)}
      variant="warning"
      title={t("budget_limits.repricing.title")}
      content={t("budget_limits.repricing.description", { count: last.budgets.length })}
      primaryButtonText={{ default: t(`budget_limits.repricing.confirm_${of}`) }}
      secondaryButtonText={t("budget_limits.repricing.cancel")}
      isSubmitting={false}
      handleClose={() => question?.answer(false)}
      handleSubmit={() => question?.answer(true)}
    >
      <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto">
        {last.budgets.map(({ id, name, number, minutes, currency, before, after }) => (
          <li key={id} className="flex flex-col text-body-xs-regular text-secondary tabular-nums">
            <span className="text-body-xs-medium break-words text-primary">
              {name} · {number}
            </span>
            {t("budget_limits.repricing.row", {
              hours: formatDuration(minutes),
              before: formatMoney(before, currency),
              after: formatMoney(after, currency),
            })}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
