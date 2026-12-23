/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TEvery, TFirstMonth } from "@plane/types";
// components
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import useDebounce from "@/hooks/use-debounce";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { useMoney } from "../helper";

const budgetService = new BudgetService();

type TAgreed = { every: TEvery; starts_on: string; quantity?: string; price?: string; currency: string };
type TAmounts = { data?: TFirstMonth; error?: unknown; isLoading: boolean; retry: () => void };

/** What a full month and a shorter first month come to. The server rounds, so the numbers are the ones on the invoice. */
export const useFirstMonth = (workspaceSlug: string, agreed: TAgreed): TAmounts => {
  // Asks once someone stops typing
  const key = useDebounce(JSON.stringify(agreed), 300);
  const { quantity, price, ...rest } = JSON.parse(key) as TAgreed;
  const isReady = Number(quantity) > 0 && Number(price) > 0;
  const { data, error, isLoading, mutate } = useSWR(
    isReady && quantity && price ? `BUDGET_FIRST_MONTH_${workspaceSlug}_${key}` : null,
    () =>
      budgetService.firstMonth(workspaceSlug, { ...rest, quantity: quantity ?? "", price: price ?? "", unit: "hour" }),
    { shouldRetryOnError: false }
  );
  const isWaiting = key !== JSON.stringify(agreed);
  return { data: isWaiting ? undefined : data, error, isLoading: isLoading || isWaiting, retry: () => void mutate() };
};

function AmountsState({ isLoading, retry }: Pick<TAmounts, "isLoading" | "retry">) {
  const { t } = useTranslation();
  if (isLoading)
    return (
      <span
        aria-hidden
        className="inline-block h-4 w-32 animate-pulse rounded bg-layer-1 align-middle motion-reduce:animate-none"
      />
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {t("retainers.wizard.amounts_failed")}
      <Button variant="secondary" size="sm" stretch="auto" label={t("retainers.wizard.try_again")} onClick={retry} />
    </span>
  );
}

/** "That's €4,000.00 a month." Next to the price while someone types it. */
export function FeeNote(props: { amounts: TAmounts; every: TEvery; currency: string; hasNumbers: boolean }) {
  const { amounts, every, currency, hasNumbers } = props;
  const { t } = useTranslation();
  const formatMoney = useMoney();

  if (!hasNumbers) return null;
  if (!amounts.data) return <AmountsState {...amounts} />;
  return <span>{t("retainers.wizard.fee", { every, amount: formatMoney(amounts.data.full.amount, currency) })}</span>;
}

/** A first month that starts halfway: all of it, or by the day. */
export function FirstMonthStep(props: {
  amounts: TAmounts;
  currency: string;
  isByDay: boolean;
  onChange: (isByDay: boolean) => void;
}) {
  const { amounts, currency, isByDay, onChange } = props;
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const describe = (part: "full" | "by_day") => {
    const share = amounts.data?.[part];
    if (!share) return amounts.isLoading ? <AmountsState {...amounts} /> : undefined;
    return t("retainers.wizard.first_amount", {
      hours: formatDuration(Math.round(Number(share.quantity) * 60)),
      amount: formatMoney(share.amount, currency),
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <WizardChoices
        options={[
          { value: "full", label: t("retainers.wizard.first_full"), description: describe("full") },
          { value: "by_day", label: t("retainers.wizard.first_by_day"), description: describe("by_day") },
        ]}
        value={isByDay ? "by_day" : "full"}
        onChange={(value) => onChange(value === "by_day")}
      />
      {!amounts.data && !amounts.isLoading && (
        <p role="alert" className="text-body-sm-regular text-secondary">
          <AmountsState {...amounts} />
        </p>
      )}
    </div>
  );
}
