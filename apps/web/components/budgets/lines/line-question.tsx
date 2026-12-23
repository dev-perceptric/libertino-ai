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
import type { TLineQuestion } from "../use-budget-changes";

/** Shown when a line can't be saved without a choice: someone else was first, or worked hours get another price. */
export function LineQuestionDialog(props: { question: TLineQuestion | undefined; currency: string }) {
  const { question, currency } = props;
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
  const isChanged = last.kind === "changed";
  const quote = (text: string) => text || t("budgets.changed.empty");

  return (
    <ConfirmDialog
      isOpen={Boolean(question)}
      variant="warning"
      title={isChanged ? t("budgets.changed.title", { name: last.name }) : t("budgets.repricing.title")}
      content={
        isChanged
          ? t("budgets.changed.description", { theirs: quote(last.theirs), yours: quote(last.yours) })
          : t("budgets.repricing.description", {
              hours: formatDuration(last.minutes),
              before: formatMoney(last.before, currency),
              after: formatMoney(last.after, currency),
            })
      }
      primaryButtonText={{ default: t(isChanged ? "budgets.changed.keep_mine" : "budgets.repricing.confirm") }}
      secondaryButtonText={t(isChanged ? "budgets.changed.keep_theirs" : "budgets.repricing.cancel")}
      isSubmitting={false}
      handleClose={() => question?.answer(false)}
      handleSubmit={() => question?.answer(true)}
    />
  );
}
