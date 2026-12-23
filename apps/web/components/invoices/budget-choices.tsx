/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceChoice, TInvoiceChoiceBudget } from "@plane/types";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { readPercent } from "../billing-settings/percent";
import { useMonth } from "./helper";
import type { TBudgetPick } from "./picks";
import { getMonthKey, getMonthParts } from "./picks";

/** How much of a fixed price someone typed, or `undefined` when it isn't a number we can use. */
export const useReadPart = () => {
  const { read } = useNumbers();
  return ({ part, isPercent }: TBudgetPick): string | undefined => {
    const value = isPercent ? readPercent(part) : read(part);
    return Number(value) > 0 ? value : undefined;
  };
};

type TPart = Extract<TInvoiceChoice, { key: "part" }>;

function PartFields(props: {
  budget: TInvoiceChoiceBudget;
  choice: TPart;
  pick: TBudgetPick;
  onChange: (pick: TBudgetPick) => void;
}) {
  const { budget, choice, pick, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();

  return (
    <div className="flex flex-col gap-1.5 ps-7">
      <div className="flex flex-wrap items-end gap-2">
        <span className="w-32">
          <InputField
            size="lg"
            orientation="vertical"
            inputMode="decimal"
            autoComplete="off"
            maxLength={16}
            label={t("invoices.wizard.part_how")}
            value={pick.part}
            onChange={(e) => onChange({ ...pick, part: e.target.value })}
          />
        </span>
        <SelectField
          size="lg"
          width="fit"
          aria-label={`${budget.name}: ${t("invoices.wizard.part_how")}`}
          options={[
            { value: "percent", label: t("invoices.wizard.percent") },
            { value: "amount", label: `${t("invoices.wizard.amount")} (${budget.currency})` },
          ]}
          value={pick.isPercent ? "percent" : "amount"}
          onValueChange={(value) => onChange({ ...pick, isPercent: value === "percent" })}
        />
      </div>
      <p className="text-body-xs-regular text-tertiary">
        {t("invoices.wizard.part_left", {
          left: formatMoney(choice.left, budget.currency),
          agreed: formatMoney(choice.agreed, budget.currency),
        })}
      </p>
    </div>
  );
}

type Props = {
  budget: TInvoiceChoiceBudget;
  pick: TBudgetPick;
  onChange: (pick: TBudgetPick) => void;
};

/** Everything of a budget that can be billed, each with its amount. */
export function BudgetChoices(props: Props) {
  const { budget, pick, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const formatMonth = useMonth();
  // derived values
  const { currency, choices, unpriced_lines } = budget;

  const renderTick = (key: string, label: string, description: string, checked: boolean, change: Partial<TBudgetPick>) => (
    <CheckboxField
      key={key}
      size="lg"
      label={label}
      description={description}
      checked={checked}
      onCheckedChange={() => onChange({ ...pick, ...change })}
    />
  );

  const renderNote = (key: string, text: string) => (
    <p key={key} className="ps-7 text-body-xs-regular text-tertiary">
      {text}
    </p>
  );

  const renderChoice = (choice: TInvoiceChoice): ReactNode => {
    if (choice.key === "hours")
      return [
        choice.minutes > 0 &&
          renderTick(
            "hours",
            t("invoices.wizard.hours"),
            t("invoices.wizard.hours_worth", {
              hours: formatDuration(choice.minutes),
              amount: formatMoney(choice.amount, currency),
            }),
            pick.hasHours,
            { hasHours: !pick.hasHours, hasRest: false }
          ),
        choice.waiting_minutes > 0 &&
          renderNote("waiting", t("invoices.wizard.waiting", { hours: formatDuration(choice.waiting_minutes) })),
        choice.over_minutes > 0 &&
          renderNote(
            "over",
            t("invoices.wizard.over", {
              hours: formatDuration(choice.over_minutes),
              amount: formatMoney(choice.over_amount, currency),
            })
          ),
      ];
    if (choice.key === "part")
      return [
        renderTick(
          "part",
          t("invoices.wizard.part"),
          t("invoices.wizard.part_left", {
            left: formatMoney(choice.left, currency),
            agreed: formatMoney(choice.agreed, currency),
          }),
          pick.hasPart,
          { hasPart: !pick.hasPart, hasRest: false }
        ),
        pick.hasPart && (
          <PartFields key="part_how" budget={budget} choice={choice} pick={pick} onChange={onChange} />
        ),
      ];
    if (choice.key === "rest")
      return renderTick(
        "rest",
        t("invoices.wizard.rest"),
        choice.minutes
          ? t("invoices.wizard.hours_worth", {
              hours: formatDuration(choice.minutes),
              amount: formatMoney(choice.amount, currency),
            })
          : formatMoney(choice.amount, currency),
        pick.hasRest,
        // Everything can't go together with a part of it
        { hasRest: !pick.hasRest, hasHours: false, hasPart: false, months: [] }
      );
    return [
      ...getMonthParts(choice).map((part) => {
        const key = getMonthKey(choice.month, part);
        const isPicked = pick.months.includes(key);
        return renderTick(
          key,
          formatMonth(choice.month),
          part === "fee"
            ? t("invoices.wizard.month_fee", { amount: formatMoney(choice.fee, currency) })
            : t("invoices.wizard.month_extra", {
                hours: formatDuration(choice.extra_minutes),
                amount: formatMoney(choice.extra_amount, currency),
              }),
          isPicked,
          {
            months: isPicked ? pick.months.filter((other) => other !== key) : [...pick.months, key],
            hasRest: false,
          }
        );
      }),
      choice.waiting_minutes > 0 &&
        renderNote(
          `${choice.month}_waiting`,
          t("invoices.wizard.waiting", { hours: formatDuration(choice.waiting_minutes) })
        ),
    ];
  };

  return (
    <div className="flex flex-col gap-3">
      {choices.map((choice) => renderChoice(choice))}
      {!choices.length && (
        <p className="text-body-sm-regular text-tertiary">{t("invoices.wizard.nothing_to_bill")}</p>
      )}
      {unpriced_lines.length > 0 && (
        <p className="text-body-xs-regular text-tertiary">
          {t("invoices.wizard.unpriced", { lines: unpriced_lines.join(", ") })}
        </p>
      )}
    </div>
  );
}
