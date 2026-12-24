/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { CircularProgress } from "@makeplane/propel/components/circular-progress";
import { useTranslation } from "@plane/i18n";
import type { TClientPay } from "@plane/types";
// components
import { useDay, useMoney, useNumbers } from "@/components/budgets/helper";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { PayPart } from "./pay-part";
import type { TPayWait } from "./use-pay";
import { useStartPay } from "./use-pay";

type Props = {
  source: TInvoiceSource;
  /** Empty while it loads */
  pay: TClientPay | undefined;
  wait: TPayWait;
  isPreview: boolean;
  /** Something is different than what's on screen */
  onRefused: () => void;
};

function PayForm({ source, pay, onRefused }: Pick<Props, "source" | "onRefused"> & { pay: TClientPay }) {
  const { left, currency, allows_part, agency, paid } = pay;
  // states
  const [isPart, setIsPart] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { t } = useTranslation();
  const { read } = useNumbers();
  const formatMoney = useMoney();
  const { isOpening, start } = useStartPay(source);
  // derived values
  const typed = isPart ? read(amount) : left;
  const isWrong = !typed || Number(typed) <= 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isOpening) return;
    if (isWrong) return setError(t("payments.pay.part_required"));
    setError(undefined);
    const problem = await start(paid.length, isPart ? typed : undefined);
    if (!problem) return;
    setError(problem);
    onRefused();
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex flex-col items-start gap-3">
      {isPart && (
        <PayPart
          currency={currency}
          value={amount}
          error={error}
          onChange={(value) => {
            setAmount(value);
            setError(undefined);
          }}
        />
      )}
      {!isPart && error && (
        <p role="alert" className="text-body-sm-regular text-danger-primary">
          {error}
        </p>
      )}
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="full"
          label={
            isWrong
              ? t("payments.pay.short")
              : t("payments.pay.action", { amount: formatMoney(typed, currency) })
          }
          loading={isOpening}
        />
        {allows_part && (
          <Button
            variant="ghost"
            size="lg"
            stretch="full"
            label={t(isPart ? "payments.pay.all" : "payments.pay.part")}
            disabled={isOpening}
            onClick={() => {
              setIsPart(!isPart);
              setError(undefined);
            }}
          />
        )}
      </div>
      <p className="text-body-sm-regular text-tertiary">{t("payments.pay.secure", { name: agency })}</p>
    </form>
  );
}

/** Pay online, or how the payment stands. When it can't be paid online, only how to pay another way. */
export function PayBox({ source, pay, wait, isPreview, onRefused }: Props) {
  // refs
  const newsRef = useRef<HTMLDivElement>(null);
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  // derived values
  const last = pay?.paid.at(-1);

  // They come from another website, so say what happened before anything else
  useEffect(() => {
    if (wait === "arrived" && pay) newsRef.current?.focus();
  }, [wait, pay]);

  const getNews = (): ReactNode => {
    if (wait === "checking")
      return (
        <span className="flex items-center gap-2">
          <CircularProgress size="sm" aria-hidden />
          {t("payments.pay.checking")}
        </span>
      );
    if (!pay) return null;
    const { currency, on_its_way, why_not, failed, agency } = pay;
    if (on_its_way) return t("payments.pay.on_its_way", { amount: formatMoney(on_its_way.amount, currency) });
    // The title says that all of it is paid
    if (why_not === "paid" || why_not === "credited") return null;
    if (wait === "waiting" && !failed) return t("payments.pay.waiting");
    const back = pay.paid.findLast(({ is_refund }) => is_refund);
    if (why_not === "refund" && back)
      return t("payments.pay.gave_back", {
        name: agency,
        amount: formatMoney(back.amount, currency),
        date: formatDay(back.date),
      });
    if (failed) return <Banner placement="inline" variant="warning" title={t("payments.pay.failed")} />;
    if (last && !last.is_refund)
      return t("payments.pay.part_paid", { amount: formatMoney(last.amount, currency), date: formatDay(last.date) });
    return null;
  };

  const canPay = pay?.can_pay && wait !== "checking" && !(wait === "waiting" && !pay.failed);
  const news = getNews();

  return (
    <div className="flex flex-col gap-4">
      <div ref={newsRef} tabIndex={-1} role="status" className="text-body-sm-regular text-secondary outline-none empty:hidden">
        {news}
      </div>
      {canPay &&
        (isPreview ? (
          <p className="text-body-sm-regular text-tertiary">{t("payments.pay.preview")}</p>
        ) : (
          <PayForm source={source} pay={pay} onRefused={onRefused} />
        ))}
    </div>
  );
}
