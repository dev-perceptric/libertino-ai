/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Badge } from "@makeplane/propel/components/badge";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TPaymentAccount, TPaymentAccountState } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { useShowProblem } from "@/components/invoices/helper";
import { toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { paymentsService } from "@/hooks/use-payments";

const STRIPE_DASHBOARD = "https://dashboard.stripe.com/";

const VARIANTS: Record<TPaymentAccountState, "neutral" | "info" | "warning"> = {
  ready: "neutral",
  checking: "info",
  unfinished: "warning",
  restricted: "warning",
};

/** Names clients know from the payment page. Others are left out, because Stripe's own names mean nothing to people. */
const BRANDS: Record<string, string> = {
  link: "Link",
  sepa_debit: "SEPA",
  bacs_debit: "Bacs",
  au_becs_debit: "BECS",
  acss_debit: "PAD",
  us_bank_account: "ACH",
  us_bank_account_ach: "ACH",
  ideal: "iDEAL",
  bancontact: "Bancontact",
  eps: "EPS",
  p24: "Przelewy24",
  blik: "BLIK",
  twint: "TWINT",
  klarna: "Klarna",
  paypal: "PayPal",
};

type Props = {
  workspaceSlug: string;
  account: TPaymentAccount & { state: TPaymentAccountState };
  isOpening: boolean;
  onGoOn: () => void;
  onChange: (account: TPaymentAccount) => void;
};

/** How the Stripe account stands, and what to do next. */
export function StateCard({ workspaceSlug, account, isOpening, onGoOn, onChange }: Props) {
  const { state, is_live, can_take = [], allows_part = false, connected_by, connected_at } = account;
  // states
  const [busy, setBusy] = useState<"check" | "part" | "stop" | undefined>();
  const [isStopOpen, setIsStopOpen] = useState(false);
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const showProblem = useShowProblem();
  // derived values
  const isReady = state === "ready";
  const ways = can_take.flatMap((way) => {
    if (way === "card") return [t("payments.account.by_card")];
    return BRANDS[way] ? [BRANDS[way]] : [];
  });
  const connectedOn = connected_at ? formatDay(toPayloadDate(new Date(connected_at))) : "";

  const run = async (what: NonNullable<typeof busy>, change: () => Promise<TPaymentAccount>) => {
    setBusy(what);
    try {
      onChange(await change());
    } catch (problem) {
      showProblem(problem, t("payments.account.failed"));
    }
    setBusy(undefined);
  };

  const handleStop = async () => {
    await run("stop", () => paymentsService.disconnect(workspaceSlug));
    setIsStopOpen(false);
  };

  const renderAction = () => {
    if (isReady) return undefined;
    if (state === "checking")
      return (
        <Button
          variant="secondary"
          size="sm"
          stretch="auto"
          label={t("payments.account.check_again")}
          loading={busy === "check"}
          onClick={() => void run("check", () => paymentsService.checkAccount(workspaceSlug))}
        />
      );
    return (
      <Button
        variant="primary"
        size="sm"
        stretch="auto"
        label={t("payments.account.go_on")}
        loading={isOpening}
        onClick={onGoOn}
      />
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <Banner
        placement="inline"
        variant={VARIANTS[state]}
        title={t(`payments.account.${state}`)}
        actions={renderAction()}
      />
      <div className="flex flex-col gap-4 rounded-lg border border-subtle p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body-xs-regular text-secondary">
            {connected_by
              ? t("payments.account.connected", { name: connected_by, date: connectedOn })
              : t("payments.account.connected_on", { date: connectedOn })}
          </p>
          {is_live === false && <Badge variant="warning" size="md" label={t("payments.account.test")} />}
        </div>
        {isReady && ways.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body-xs-regular text-secondary">{t("payments.account.can_take")}</span>
            <ul className="flex flex-wrap gap-1.5">
              {ways.map((way) => (
                <li key={way} className="flex">
                  <Badge variant="neutral" size="md" label={way} />
                </li>
              ))}
            </ul>
          </div>
        )}
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("payments.account.allows_part")}
          description={t("payments.account.allows_part_hint")}
          checked={allows_part}
          disabled={busy === "part"}
          onCheckedChange={(checked) =>
            void run("part", () => paymentsService.updateAccount(workspaceSlug, { allows_part: checked }))
          }
        />
        <div className="flex flex-wrap gap-2">
          <AnchorButton
            variant="secondary"
            size="lg"
            href={STRIPE_DASHBOARD}
            target="_blank"
            rel="noreferrer"
            label={t("payments.account.open_stripe")}
          />
          <Button
            variant="ghost"
            size="lg"
            stretch="auto"
            label={t("payments.account.stop")}
            onClick={() => setIsStopOpen(true)}
          />
        </div>
      </div>
      <ConfirmDialog
        isOpen={isStopOpen}
        title={t("payments.account.stop_title")}
        content={t("payments.account.stop_description")}
        primaryButtonText={{ loading: t("payments.account.stop"), default: t("payments.account.stop") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={busy === "stop"}
        handleClose={() => setIsStopOpen(false)}
        handleSubmit={handleStop}
      />
    </div>
  );
}
