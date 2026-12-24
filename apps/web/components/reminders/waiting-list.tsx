/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TWaitingReminder } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
import { useShowProblem } from "@/components/invoices/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { remindersService, useWaitingReminders } from "@/hooks/use-reminders";
// local imports
import { useReminderMoment } from "./helper";

type TAction = "send" | "skip";

/** Reminders that go out once someone says so. Nothing when there are none. */
export function WaitingList({ workspaceSlug }: { workspaceSlug: string }) {
  // states
  const [busy, setBusy] = useState<{ id: string; action: TAction } | undefined>();
  const [hasActed, setHasActed] = useState(false);
  const [skipping, setSkipping] = useState<TWaitingReminder | undefined>();
  // The row that comes after the one that went, for the keyboard. Empty: the heading
  const [next, setNext] = useState<{ id?: string } | undefined>();
  // refs
  const sectionRef = useRef<HTMLElement>(null);
  // hooks
  const { data, mutate } = useWaitingReminders(workspaceSlug);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const getMoment = useReminderMoment();
  const showProblem = useShowProblem();

  useEffect(() => {
    if (!next || skipping) return;
    const row = sectionRef.current?.querySelector<HTMLElement>(`[data-reminder="${next.id}"] a`);
    (row ?? sectionRef.current?.querySelector<HTMLElement>("h2"))?.focus();
    setNext(undefined);
  }, [next, skipping]);

  // Once they did the last one, it says so instead of leaving a gap
  if (!data || (!data.results.length && !hasActed)) return null;

  const act = async ({ id, invoice_id }: TWaitingReminder, action: TAction) => {
    setBusy({ id, action });
    const position = data.results.findIndex((row) => row.id === id);
    const after = data.results[position + 1] ?? data.results[position - 1];
    let isDone = false;
    try {
      await remindersService.changeOne(workspaceSlug, invoice_id, id, action, today());
      isDone = true;
      setHasActed(true);
      const title = t(action === "send" ? "invoice_reminders.invoice.sent" : "invoice_reminders.waiting.skipped");
      setToast({ type: "success", title });
    } catch (problem) {
      showProblem(problem, t("invoice_reminders.invoice.failed"));
    }
    await mutate();
    setBusy(undefined);
    setSkipping(undefined);
    if (isDone) setNext({ id: after?.id });
  };

  return (
    <section
      ref={sectionRef}
      aria-labelledby="waiting-reminders"
      className="flex flex-col rounded-lg border border-subtle"
    >
      <h2
        id="waiting-reminders"
        tabIndex={-1}
        className={cn(
          "rounded-lg px-4 text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong",
          {
            "pt-3 pb-1 text-body-sm-semibold": data.total > 0,
            "py-3 text-body-xs-regular": !data.total,
          }
        )}
      >
        {data.total ? t("invoice_reminders.waiting.title", { count: data.total }) : t("invoice_reminders.waiting.none")}
      </h2>
      <ul className="flex flex-col divide-y divide-subtle">
        {data.results.map((reminder) => {
          const { id, invoice_id, number, client_name, left, currency, days, subject, text } = reminder;
          return (
            <li key={id} data-reminder={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="flex min-w-48 flex-1 flex-col gap-0.5">
                <Link
                  href={`/${workspaceSlug}/invoices/${invoice_id}/`}
                  className="w-fit rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                >
                  {number}
                </Link>
                <span className="text-caption-md-regular break-words text-tertiary">
                  {[
                    t("invoice_reminders.waiting.row", {
                      client: client_name,
                      amount: formatMoney(left, currency),
                    }),
                    getMoment(days),
                  ].join(" · ")}
                </span>
              </span>
              <span className="flex gap-2">
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("invoice_reminders.invoice.send")}
                  aria-label={t("invoice_reminders.waiting.send", { number })}
                  loading={busy?.id === id && busy.action === "send"}
                  disabled={Boolean(busy)}
                  onClick={() => void act(reminder, "send")}
                />
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("invoice_reminders.invoice.skip")}
                  aria-label={t("invoice_reminders.waiting.skip", { number })}
                  disabled={Boolean(busy)}
                  onClick={() => setSkipping(reminder)}
                />
              </span>
              <details className="w-full text-body-xs-regular text-secondary">
                <summary className="w-fit cursor-pointer rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-accent-strong">
                  {t("invoice_reminders.waiting.read")}
                </summary>
                <div className="mt-2 flex flex-col gap-1 rounded-md bg-layer-2 p-3">
                  <p className="text-body-xs-semibold break-words text-primary">{subject}</p>
                  <p className="break-words whitespace-pre-wrap">{text}</p>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        isOpen={Boolean(skipping)}
        variant="primary"
        title={t("invoice_reminders.waiting.skip_title", { number: skipping?.number ?? "" })}
        content={t("invoice_reminders.invoice.skip_description")}
        primaryButtonText={{
          loading: t("invoice_reminders.invoice.skip"),
          default: t("invoice_reminders.invoice.skip"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={busy?.action === "skip"}
        handleClose={() => setSkipping(undefined)}
        handleSubmit={async () => {
          if (skipping) await act(skipping, "skip");
        }}
      />
    </section>
  );
}
