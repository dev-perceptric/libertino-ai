/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceReminder, TInvoiceReminders } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useShowProblem } from "@/components/invoices/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { useReloadHistory } from "@/hooks/use-record-activity";
import { remindersService, useInvoiceReminders } from "@/hooks/use-reminders";
// local imports
import { SendNowDialog } from "./send-now-dialog";

type TBusy = "skip" | "send" | "pause";

type Props = { workspaceSlug: string; invoice: TInvoice };

/** Which reminder goes out next, and what went out before. */
export function InvoiceReminders({ workspaceSlug, invoice }: Props) {
  // states
  const [busy, setBusy] = useState<TBusy | undefined>();
  const [skipping, setSkipping] = useState<TInvoiceReminder | undefined>();
  const [isSendingNow, setIsSendingNow] = useState(false);
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const { data, error, mutate } = useInvoiceReminders(workspaceSlug, invoice);
  const reloadHistory = useReloadHistory(workspaceSlug, "invoice", invoice.id);
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const showProblem = useShowProblem();
  // derived values
  const isOpen = invoice.state === "sent" || invoice.state === "partly_paid";
  // Nobody reminds a client about something that's paid
  if (invoice.kind !== "invoice" || (!isOpen && !data?.reminders.length)) return null;

  const show = (reminders: TInvoiceReminders) => {
    void mutate(reminders, { revalidate: false });
    void reloadHistory();
  };

  const run = async (what: TBusy, change: () => Promise<TInvoiceReminders>) => {
    setBusy(what);
    try {
      show(await change());
    } catch (problem) {
      showProblem(problem, t("invoice_reminders.invoice.failed"));
      // It can be paid or sent in the meantime
      void mutate();
    }
    setBusy(undefined);
    setSkipping(undefined);
  };

  const getNote = ({ state, on, sent_at, amount, reason }: TInvoiceReminder): string => {
    if (state === "sent") {
      const date = formatDay(on);
      return sent_at && amount
        ? t("invoice_reminders.invoice.sent_amount", { date, amount: formatMoney(amount, invoice.currency) })
        : t("invoice_reminders.invoice.sent_on", { date });
    }
    if (state === "skipped") return t(`invoice_reminders.invoice.skipped.${reason || "person"}`);
    return formatDay(on);
  };

  const renderReminder = (reminder: TInvoiceReminder) => (
    <li key={reminder.id} className="flex flex-col py-2">
      <span className="text-body-xs-medium break-words text-primary">{reminder.subject}</span>
      <span className="text-caption-md-regular text-tertiary">{getNote(reminder)}</span>
    </li>
  );

  const renderContent = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    const { paused, gets_reminders, reminders } = data;
    const waiting = reminders.find(({ state }) => state === "waiting");
    const next = waiting ?? reminders.find(({ state }) => state === "planned");

    const getStatus = (): string => {
      if (paused) return t(`invoice_reminders.invoice.paused.${paused}`);
      if (waiting) return t("invoice_reminders.invoice.waiting", { date: formatDay(waiting.on) });
      if (next) return t("invoice_reminders.invoice.next", { date: formatDay(next.on) });
      return gets_reminders
        ? t("invoice_reminders.invoice.none")
        : t("invoice_reminders.invoice.off", { client: invoice.client_name });
    };

    return (
      <>
        {isOpen && (
          <p aria-live="polite" className="text-body-xs-regular text-secondary">
            {getStatus()}
          </p>
        )}
        {isOpen && seesAll && (
          <div className="flex flex-wrap gap-2">
            {!paused && waiting && (
              <Button
                variant="primary"
                size="md"
                stretch="auto"
                label={t("invoice_reminders.invoice.send")}
                loading={busy === "send"}
                onClick={() =>
                  void run("send", () =>
                    remindersService.changeOne(workspaceSlug, invoice.id, waiting.id, "send", today())
                  )
                }
              />
            )}
            {!paused && next && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("invoice_reminders.invoice.skip")}
                disabled={busy === "send"}
                onClick={() => setSkipping(next)}
              />
            )}
            {!paused && !waiting && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("invoice_reminders.invoice.send_now")}
                onClick={() => setIsSendingNow(true)}
              />
            )}
            {(paused === "person" || (!paused && next)) && (
              <Button
                variant={paused ? "secondary" : "ghost"}
                size="md"
                stretch="auto"
                label={t(paused ? "invoice_reminders.invoice.resume" : "invoice_reminders.invoice.pause")}
                loading={busy === "pause"}
                onClick={() =>
                  void run("pause", () =>
                    remindersService.changeInvoice(
                      workspaceSlug,
                      invoice.id,
                      { action: paused ? "resume" : "pause" },
                      today()
                    )
                  )
                }
              />
            )}
          </div>
        )}
        {reminders.length > 0 && (
          <Collapsible trigger={t("invoice_reminders.invoice.all")}>
            <ul className="flex flex-col divide-y divide-subtle">{reminders.map(renderReminder)}</ul>
          </Collapsible>
        )}
        <SendNowDialog
          workspaceSlug={workspaceSlug}
          invoice={invoice}
          reminders={data}
          isOpen={isSendingNow}
          onSent={show}
          onClose={() => setIsSendingNow(false)}
        />
      </>
    );
  };

  return (
    <section aria-labelledby="reminders" className="flex flex-col gap-3">
      <h2 id="reminders" className="text-body-md-semibold text-primary">
        {t("invoice_reminders.invoice.title")}
      </h2>
      {renderContent()}
      <ConfirmDialog
        isOpen={Boolean(skipping)}
        variant="primary"
        title={t("invoice_reminders.invoice.skip_title", { date: skipping ? formatDay(skipping.on) : "" })}
        content={t("invoice_reminders.invoice.skip_description")}
        primaryButtonText={{
          loading: t("invoice_reminders.invoice.skip"),
          default: t("invoice_reminders.invoice.skip"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={busy === "skip"}
        handleClose={() => setSkipping(undefined)}
        handleSubmit={async () => {
          if (skipping)
            await run("skip", () =>
              remindersService.changeOne(workspaceSlug, invoice.id, skipping.id, "skip", today())
            );
        }}
      />
    </section>
  );
}
