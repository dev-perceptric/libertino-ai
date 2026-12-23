/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { useDay, useMoney, useNumbers } from "../helper";
import { usePeriodName } from "./helper";

/** What the numbers of a line don't say: it isn't in this month, someone set its hours, or it changes later. */
export function LineMonthNote(props: { budget: TBudgetDetail; line: TBudgetLine; isIndented?: boolean }) {
  const { budget, line, isIndented } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const { write } = useNumbers();
  const getPeriodName = usePeriodName();
  // derived values
  const { month, upcoming } = line;
  const correction = month?.correction;

  const getTerms = () => {
    if (!upcoming) return undefined;
    const price = upcoming.price ?? line.client_price;
    const isSame =
      Number(upcoming.quantity) === Number(line.quantity) &&
      (upcoming.price === undefined || Number(price) === Number(line.price ?? line.client_price)) &&
      Number(upcoming.discount ?? 0) === Number(line.discount ?? 0);
    const date = formatDay(upcoming.starts_on);
    // Someone who sees no prices can hear about another month of the same terms
    if (month && isSame) return t("retainers.answer.upcoming_rules", { date });
    const quantity =
      line.unit === "hour" ? formatDuration(Number(upcoming.quantity ?? 0) * 60) : write(upcoming.quantity);
    const terms = price
      ? t("retainers.answer.upcoming_price", { quantity, price: formatMoney(price, budget.currency) })
      : quantity;
    return t("retainers.answer.upcoming", { terms, date });
  };
  const getCorrection = () => {
    if (!correction) return undefined;
    const values = {
      hours: formatDuration(correction.minutes),
      name: correction.by ?? "",
      note: correction.note ?? "",
    };
    if (correction.by)
      return t(correction.note ? "retainers.correction.set_by" : "retainers.correction.set_by_only", values);
    return t(correction.note ? "retainers.correction.set" : "retainers.correction.set_only", values);
  };
  const notes = [
    !month && budget.period && t("retainers.answer.not_there", { period: getPeriodName(budget.period, budget.every) }),
    getCorrection(),
    getTerms(),
  ].filter((note): note is string => Boolean(note));

  return notes.map((note) => (
    <span
      key={note}
      className={cn(
        "max-w-80 pb-1.5 text-caption-md-regular whitespace-normal text-tertiary tabular-nums",
        isIndented ? "ps-10 pe-3 pointer-coarse:ps-3" : "px-3"
      )}
    >
      {note}
    </span>
  ));
}
