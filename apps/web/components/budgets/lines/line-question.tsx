/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { useMoney } from "../helper";
import { usePeriodName } from "../retainer/helper";
import { WhenQuestion } from "../retainer/when-question";
import type { TLineQuestion } from "../use-budget-changes";

/** Shown when a line can't be saved without a choice: someone else was first, worked hours get another price, or a
 * change to a retainer can start in two months. */
export function LineQuestionDialog(props: { question: TLineQuestion | undefined; currency: string }) {
  const { question, currency } = props;
  // The words stay while the dialog closes
  const [last, setLast] = useState(question);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getPeriodName = usePeriodName();

  useEffect(() => {
    if (question) setLast(question);
  }, [question]);

  if (!last) return null;
  if (last.kind === "from_when") return <WhenQuestion question={last} isOpen={question === last} currency={currency} />;

  const getWords = () => {
    if (last.kind === "changed") {
      const quote = (text: string) => text || t("budgets.changed.empty");
      return {
        title: t("budgets.changed.title", { name: last.name }),
        content: t("budgets.changed.description", { theirs: quote(last.theirs), yours: quote(last.yours) }),
        confirm: t("budgets.changed.keep_mine"),
        cancel: t("budgets.changed.keep_theirs"),
      };
    }
    const amounts = { before: formatMoney(last.before, currency), after: formatMoney(last.after, currency) };
    const cancel = t("budgets.repricing.cancel");
    if (last.kind === "fee_change")
      return {
        title: t("retainers.change.fee_title", { period: getPeriodName(last.period, last.every, true) }),
        content: t("retainers.change.fee_description", amounts),
        confirm: t("retainers.change.fee_confirm"),
        cancel,
      };
    return {
      title: t("budgets.repricing.title"),
      content: t("budgets.repricing.description", { hours: formatDuration(last.minutes), ...amounts }),
      confirm: t("budgets.repricing.confirm"),
      cancel,
    };
  };
  const { title, content, confirm, cancel } = getWords();
  const answer = (goesOn: boolean) => {
    if (question && question.kind !== "from_when") question.answer(goesOn);
  };

  return (
    <ConfirmDialog
      isOpen={Boolean(question)}
      variant="warning"
      title={title}
      content={content}
      primaryButtonText={{ default: confirm }}
      secondaryButtonText={cancel}
      isSubmitting={false}
      handleClose={() => answer(false)}
      handleSubmit={() => answer(true)}
    />
  );
}
