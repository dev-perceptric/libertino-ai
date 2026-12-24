/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceLine } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { today, useDuration } from "@/components/time-tracking/helper";
// hooks
import { invoiceService, useInvoiceAccess } from "@/hooks/use-invoices";
// local imports
import { useShowProblem } from "./helper";
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

const LINK =
  "rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong";

/** What a draft still needs, with a way to fill in each of them. */
export function MissingList({ workspaceSlug, missing }: { workspaceSlug: string } & Pick<TInvoice, "missing">) {
  // hooks
  const { isAdmin, seesAll } = useInvoiceAccess(workspaceSlug);
  const { t } = useTranslation();

  return (
    <ul className="flex flex-col gap-1">
      {missing.map(({ key, url }) => {
        // Our own details are for admins, those of a client for whoever sees all money
        const canFillIn = url?.includes("/settings/") ? isAdmin : seesAll;
        return (
          <li key={key} className="flex flex-wrap gap-x-2 text-body-xs-regular text-secondary">
            <span>{t(`invoices.missing.${key}`)}</span>
            {url && canFillIn && (
              <Link
                href={url}
                className={LINK}
                aria-label={`${t(`invoices.missing.${key}`)}: ${t("invoices.missing.fill_in")}`}
              >
                {t("invoices.missing.fill_in")}
              </Link>
            )}
            {url && !canFillIn && <span className="text-tertiary">{t("invoices.missing.ask_admin")}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Everything to know before a draft goes out. */
export function DraftNotes({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const showProblem = useShowProblem();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const { t } = useTranslation();
  // derived values
  const { missing, goes_with, replaces, credits, date_warning, currency, state } = invoice;
  const isCredit = invoice.kind === "credit_note";
  const changed = invoice.lines.filter((line) => line.changed);

  const run = async (change: (version: number) => Promise<TInvoice>) => {
    setIsBusy(true);
    const error = getError(await save(change));
    setIsBusy(false);
    if (error) showProblem({ error });
  };

  /** The first thing that explains the new amount. */
  const getChange = (line: TInvoiceLine): string => {
    if (!line.changed) return "";
    const { minutes_before, price_before, amount_before } = line.changed;
    const [name] = line.text.split("\n");
    if (minutes_before !== line.minutes)
      return t("invoices.changes.hours", {
        name,
        before: formatDuration(minutes_before),
        after: formatDuration(line.minutes),
      });
    const isPrice = price_before && line.price && price_before !== line.price;
    const [before, after] = isPrice ? [price_before, line.price] : [amount_before, line.amount];
    return t(isPrice ? "invoices.changes.price" : "invoices.changes.amount", {
      name,
      before: formatMoney(before ?? "0", currency),
      after: formatMoney(after ?? "0", currency),
    });
  };

  const renderButton = (label: string, onClick: () => void): ReactNode => (
    <Button variant="secondary" size="sm" stretch="auto" label={label} loading={isBusy} onClick={onClick} />
  );

  return (
    <div className="flex flex-col gap-3 empty:hidden">
      {state === "scheduled" && invoice.send_on && (
        <Banner
          size="md"
          variant="info"
          placement="inline"
          title={t("invoices.notes.scheduled", { date: formatDay(invoice.send_on) })}
          actions={
            seesAll &&
            renderButton(
              t("invoices.notes.unschedule"),
              () => void run(() => invoiceService.unschedule(workspaceSlug, invoice.id))
            )
          }
        />
      )}
      {changed.length > 0 && (
        <Banner
          size="md"
          variant="info"
          placement="inline"
          title={t("invoices.changes.title", { count: changed.length })}
          description={
            <ul className="flex flex-col gap-0.5">
              {changed.map((line) => (
                <li key={line.id}>{getChange(line)}</li>
              ))}
            </ul>
          }
          actions={renderButton(
            t("invoices.changes.seen"),
            () => void run((version) => invoiceService.markSeen(workspaceSlug, invoice.id, version, today()))
          )}
        />
      )}
      {missing.length > 0 && (
        <Banner
          size="md"
          variant="warning"
          placement="inline"
          title={t("invoices.notes.missing_title")}
          description={<MissingList workspaceSlug={workspaceSlug} missing={missing} />}
        />
      )}
      {goes_with && (
        <Banner
          size="md"
          variant="neutral"
          placement="inline"
          title={
            isCredit
              ? t("invoices.notes.goes_with_invoice")
              : t("invoices.notes.goes_with_credit", { number: replaces?.number ?? "" })
          }
          actions={
            isCredit && (
              <Link href={`/${workspaceSlug}/invoices/${goes_with}/`} className={LINK}>
                {t("invoices.notes.open_invoice")}
              </Link>
            )
          }
        />
      )}
      {isCredit && !goes_with && credits && (
        <Banner
          size="md"
          variant="neutral"
          placement="inline"
          title={t("invoices.notes.credit_draft", { number: credits.number })}
        />
      )}
      {date_warning && (
        <Banner
          size="md"
          variant="warning"
          placement="inline"
          title={t("invoices.notes.date_warning", {
            number: date_warning.number,
            date: formatDay(date_warning.date),
          })}
        />
      )}
      {!seesAll && <p className="text-body-xs-regular text-tertiary">{t("invoices.notes.ask_to_send")}</p>}
    </div>
  );
}
