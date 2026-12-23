/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TAppliesFrom } from "@plane/types";
// local imports
import { ChoiceField } from "../choice-field";
import { useDay, useMoney } from "../helper";
import type { TLineQuestion } from "../use-budget-changes";
import { usePeriodName } from "./helper";

type Props = {
  question: Extract<TLineQuestion, { kind: "from_when" }>;
  isOpen: boolean;
  currency: string;
};

function WhenForm(props: Omit<Props, "isOpen">) {
  const { question, currency } = props;
  const { current, next, every, fee, answer } = question;
  // states
  const [appliesFrom, setAppliesFrom] = useState<TAppliesFrom>("next");
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const getPeriodName = usePeriodName();
  // derived values
  const period = getPeriodName(current, every, true);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    answer(appliesFrom);
  };

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("retainers.change.title")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <ChoiceField<TAppliesFrom>
            name="applies_from"
            label={t("retainers.change.label", { every })}
            options={[
              next
                ? {
                    value: "next",
                    label: t("retainers.change.next", { date: formatDay(next) }),
                    description: t("retainers.change.next_description", { period }),
                  }
                : {
                    value: "next",
                    label: t("retainers.change.next_resumed"),
                    description: t("retainers.change.next_resumed_description"),
                  },
              {
                value: "current",
                label: t("retainers.change.current", { date: formatDay(current.starts_on) }),
                description: fee
                  ? t("retainers.change.current_fee", {
                      period,
                      before: formatMoney(fee.before, currency),
                      after: formatMoney(fee.after, currency),
                    })
                  : t("retainers.change.current_plain", { period }),
              },
            ]}
            value={appliesFrom}
            onChange={setAppliesFrom}
          />
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("retainers.change.cancel")}
          onClick={() => answer(undefined)}
        />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={t("retainers.change.save")} />
      </DialogActions>
    </form>
  );
}

/** Which month of a retainer a change starts in. The next one, unless someone says it's for this one already. */
export function WhenQuestion(props: Props) {
  const { question, isOpen, currency } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) question.answer(undefined);
      }}
    >
      <DialogContent size="sm">
        <WhenForm question={question} currency={currency} />
      </DialogContent>
    </Dialog>
  );
}
