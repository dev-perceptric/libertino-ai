/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TWaitingReminder } from "@plane/types";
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
  // hooks
  const { data, mutate } = useWaitingReminders(workspaceSlug);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const getMoment = useReminderMoment();
  const showProblem = useShowProblem();
  if (!data?.results.length) return null;

  const act = async ({ id, invoice_id }: TWaitingReminder, action: TAction) => {
    setBusy({ id, action });
    try {
      await remindersService.changeOne(workspaceSlug, invoice_id, id, action, today());
      if (action === "send") setToast({ type: "success", title: t("invoice_reminders.invoice.sent") });
    } catch (problem) {
      showProblem(problem, t("invoice_reminders.invoice.failed"));
    }
    await mutate();
    setBusy(undefined);
  };

  return (
    <section aria-labelledby="waiting-reminders" className="flex flex-col rounded-lg border border-subtle">
      <h2 id="waiting-reminders" className="px-4 pt-3 pb-1 text-body-sm-semibold text-primary">
        {t("invoice_reminders.waiting.title", { count: data.total })}
      </h2>
      <ul className="flex flex-col divide-y divide-subtle">
        {data.results.map((reminder) => {
          const { id, invoice_id, number, client_name, left, currency, days, subject, text } = reminder;
          return (
            <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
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
                  loading={busy?.id === id && busy.action === "skip"}
                  disabled={Boolean(busy)}
                  onClick={() => void act(reminder, "skip")}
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
    </section>
  );
}
