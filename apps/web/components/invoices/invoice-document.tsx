/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { AttachOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceContent, TInvoiceContentLine, TInvoiceFile, TInvoiceParty, TInvoiceStyle } from "@plane/types";
import { cn, getFileURL } from "@plane/utils";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { useCountryNames } from "@/components/working-hours/use-country-names";
// local imports
import { getAddressLines, usePercent, useQuantity } from "./helper";

// Groups of four, to read an IBAN aloud: "NL91ABNA0417164300" becomes "NL91 ABNA 0417 1643 00", "NL91" stays
// https://regex101.com/?flavor=javascript&regex=%28.%7B4%7D%29%28%3F%3D.%29&flags=g&testString=NL91ABNA0417164300%0ANL91
const GROUP_OF_FOUR = /(.{4})(?=.)/g;

// The logo of a sent invoice is kept inside it
const INLINE_PICTURE = "data:";

const HEAD = "py-2 text-caption-md-medium text-tertiary";
const CELL = "py-2.5 align-top text-body-xs-regular";

/** Fields of a draft, in the places where the document shows the plain text. */
export type TDocumentSlots = {
  facts?: ReactNode;
  lines?: ReactNode;
  note?: ReactNode;
};

type Props = {
  content: TInvoiceContent;
  style?: Partial<TInvoiceStyle>;
  slots?: TDocumentSlots;
  isDraft?: boolean;
  /** Without it, files are only named. */
  onOpenFile?: (file: TInvoiceFile) => void;
};

function Fact(props: { label: string; children: ReactNode }) {
  const { label, children } = props;
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-caption-md-regular text-tertiary">{label}</dt>
      <dd className="text-body-xs-regular break-words text-primary">{children}</dd>
    </div>
  );
}

function Party(props: { label: string; party: TInvoiceParty }) {
  const { label, party } = props;
  // hooks
  const { t } = useTranslation();
  const getCountryName = useCountryNames();

  return (
    <div className="flex min-w-0 flex-col text-body-xs-regular break-words text-secondary">
      <span className="text-caption-md-regular text-tertiary">{label}</span>
      <span className="text-body-xs-medium text-primary">{party.name}</span>
      {getAddressLines(party.address, getCountryName).map((line) => (
        <span key={line}>{line}</span>
      ))}
      {party.tax_number && (
        <span>
          {t("invoices.document.tax_number")}: {party.tax_number}
        </span>
      )}
      {party.company_number && (
        <span>
          {t("invoices.document.company_number")}: {party.company_number}
        </span>
      )}
    </div>
  );
}

function Facts({ content }: { content: TInvoiceContent }) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const { date, due_date, reference, po_number, period } = content;

  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      {date && <Fact label={t("invoices.document.date")}>{formatDay(date)}</Fact>}
      {content.kind === "invoice" && due_date && <Fact label={t("invoices.document.due")}>{formatDay(due_date)}</Fact>}
      {reference && <Fact label={t("invoices.document.reference")}>{reference}</Fact>}
      {po_number && <Fact label={t("invoices.document.po_number")}>{po_number}</Fact>}
      {period && (
        <Fact label={t("invoices.document.period")}>
          {[...new Set([period.from, period.to])].map((day) => formatDay(day)).join(" – ")}
        </Fact>
      )}
    </dl>
  );
}

function Lines({ content }: { content: TInvoiceContent }) {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatPercent = usePercent();
  const { formatQuantity } = useQuantity();
  // derived values
  const { lines, currency } = content;
  const hasDiscount = lines.some(({ discount }) => Number(discount));
  const hasTax = lines.some(({ tax_percent }) => tax_percent !== null);

  if (!lines.length)
    return (
      <p className="border-y border-subtle py-6 text-body-xs-regular text-tertiary">
        {t("invoices.document.no_lines")}
      </p>
    );

  const getNote = (line: TInvoiceContentLine) =>
    [
      [formatQuantity(line), line.price !== null && formatMoney(line.price, currency)].filter(Boolean).join(" × "),
      Number(line.discount) && `${t("invoices.document.discount")} ${formatPercent(line.discount)}`,
      line.tax_percent !== null && `${t("invoices.document.tax")} ${formatPercent(line.tax_percent)}`,
    ]
      .filter(Boolean)
      .join(" · ");

  const wide = "hidden pl-4 text-end whitespace-nowrap tabular-nums @xl:table-cell";
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b-2 border-(--invoice-accent)">
          <th scope="col" className={cn(HEAD, "text-start")}>
            {t("invoices.document.description")}
          </th>
          <th scope="col" className={cn(HEAD, wide)}>
            {t("invoices.document.quantity")}
          </th>
          <th scope="col" className={cn(HEAD, wide)}>
            {t("invoices.document.price")}
          </th>
          {hasDiscount && (
            <th scope="col" className={cn(HEAD, wide)}>
              {t("invoices.document.discount")}
            </th>
          )}
          {hasTax && (
            <th scope="col" className={cn(HEAD, wide)}>
              {t("invoices.document.tax")}
            </th>
          )}
          <th scope="col" className={cn(HEAD, "pl-4 text-end")}>
            {t("invoices.document.amount")}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- lines of a document have no id, and stay in their order
          <tr key={index} className="border-b border-subtle">
            <td className={cn(CELL, "text-primary")}>
              <span className="wrap-anywhere whitespace-pre-wrap">{line.text}</span>
              <span className="block text-caption-md-regular text-tertiary tabular-nums @xl:hidden">
                {getNote(line)}
              </span>
            </td>
            <td className={cn(CELL, wide, "text-secondary")}>{formatQuantity(line)}</td>
            <td className={cn(CELL, wide, "text-secondary")}>
              {line.price !== null && formatMoney(line.price, currency)}
            </td>
            {hasDiscount && (
              <td className={cn(CELL, wide, "text-secondary")}>
                {Number(line.discount) ? formatPercent(line.discount) : null}
              </td>
            )}
            {hasTax && (
              <td className={cn(CELL, wide, "text-secondary")}>
                {line.tax_percent !== null && formatPercent(line.tax_percent)}
              </td>
            )}
            <td className={cn(CELL, "pl-4 text-end whitespace-nowrap text-primary tabular-nums")}>
              {formatMoney(line.amount, currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Totals({ content }: { content: TInvoiceContent }) {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatPercent = usePercent();
  // derived values
  const { subtotal, taxes, total, currency, kind, credit_used, to_pay } = content;

  return (
    <dl className="ml-auto flex w-full max-w-88 flex-col gap-1.5 text-body-xs-regular text-secondary tabular-nums">
      <div className="flex justify-between gap-4">
        <dt>{t("invoices.document.subtotal")}</dt>
        <dd>{formatMoney(subtotal, currency)}</dd>
      </div>
      {taxes.map((tax) => (
        <div key={`${tax.name} ${tax.percent}`} className="flex justify-between gap-4">
          <dt className="min-w-0 break-words">
            {t("invoices.document.tax_on", {
              // Many people put the percentage in the name already
              name: tax.name.includes(tax.percent) ? tax.name : `${tax.name} ${formatPercent(tax.percent)}`,
              amount: formatMoney(tax.subtotal, currency),
            })}
          </dt>
          <dd>{formatMoney(tax.amount, currency)}</dd>
        </div>
      ))}
      {credit_used && (
        <>
          <div className="flex justify-between gap-4">
            <dt>{t("payments.document.total_before")}</dt>
            <dd>{formatMoney(total, currency)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>{t("payments.document.credit_used")}</dt>
            <dd>{formatMoney(`-${credit_used}`, currency)}</dd>
          </div>
        </>
      )}
      <div className="flex justify-between gap-4 border-t-2 border-(--invoice-accent) pt-2 text-body-md-semibold text-primary">
        <dt>{t(kind === "invoice" ? "invoices.document.total" : "invoices.document.credit_total")}</dt>
        <dd>{formatMoney(to_pay ?? total, currency)}</dd>
      </div>
    </dl>
  );
}

function Payment({ content }: { content: TInvoiceContent }) {
  // hooks
  const { t } = useTranslation();
  // derived values
  const { bank } = content.seller;
  const rows = [
    { label: t("invoices.document.holder"), value: bank.holder },
    { label: t("invoices.document.bank"), value: bank.bank_name },
    { label: "IBAN", value: bank.iban?.replace(GROUP_OF_FOUR, "$1 ") },
    { label: "BIC", value: bank.bic },
    { label: t("invoices.document.account_number"), value: bank.account_number },
    { label: t("invoices.document.bank_code"), value: bank.bank_code },
  ].filter(({ value }) => value);
  if (content.kind !== "invoice" || !rows.length) return null;

  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-body-sm-semibold text-primary">{t("invoices.document.pay_to")}</h2>
      <dl className="grid grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] gap-x-6 gap-y-0.5 text-body-xs-regular">
        {rows.map(({ label, value }) => (
          <div key={label} className="contents">
            <dt className="text-tertiary">{label}</dt>
            <dd className="break-words text-primary tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {bank.note && <p className="text-body-xs-regular whitespace-pre-wrap text-secondary">{bank.note}</p>}
      {content.number && (
        <p className="text-body-xs-regular text-secondary">
          {t("invoices.document.mention", { number: content.number })}
        </p>
      )}
    </section>
  );
}

function Hours({ content }: { content: TInvoiceContent }) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const { formatHours } = useQuantity();
  if (!content.hours?.length) return null;
  // derived values
  const hasPeople = content.hours.some(({ person }) => person);

  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-body-sm-semibold text-primary">{t("invoices.document.hours")}</h2>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-(--invoice-accent)">
            <th scope="col" className={cn(HEAD, "pr-4 text-start")}>
              {t("invoices.document.date")}
            </th>
            <th scope="col" className={cn(HEAD, "text-start")}>
              {t("invoices.document.work")}
            </th>
            {hasPeople && (
              <th scope="col" className={cn(HEAD, "hidden pl-4 text-start @xl:table-cell")}>
                {t("invoices.document.person")}
              </th>
            )}
            <th scope="col" className={cn(HEAD, "pl-4 text-end")}>
              {t("invoices.document.hours")}
            </th>
          </tr>
        </thead>
        <tbody>
          {content.hours.map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows of a document have no id, and stay in their order
            <tr key={index} className="border-b border-subtle">
              <td className={cn(CELL, "pr-4 whitespace-nowrap text-secondary")}>{formatDay(row.date)}</td>
              <td className={cn(CELL, "wrap-anywhere text-primary")}>
                {row.text}
                {row.note && <span className="block text-caption-md-regular text-tertiary">{row.note}</span>}
                {row.person && (
                  <span className="block text-caption-md-regular text-tertiary @xl:hidden">{row.person}</span>
                )}
              </td>
              {hasPeople && (
                <td className={cn(CELL, "hidden pl-4 whitespace-nowrap text-secondary @xl:table-cell")}>
                  {row.person}
                </td>
              )}
              <td className={cn(CELL, "pl-4 text-end whitespace-nowrap text-primary tabular-nums")}>
                {formatHours(row.minutes)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * The invoice itself, for a draft, what was sent, the portal and the sample. It has the same parts in the same order as
 * the PDF, and shows the amounts it gets without adding anything up.
 */
export function InvoiceDocument(props: Props) {
  const { content, style = {}, slots = {}, isDraft, onOpenFile } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const kind = t(content.kind === "invoice" ? "invoices.invoice" : "invoices.credit_note");
  const taxNotes = content.taxes.map(({ note }) => note).filter(Boolean);

  return (
    <article
      aria-label={t("invoices.document.title", { kind, number: content.number })}
      className="@container w-full rounded-lg border border-subtle bg-surface-1"
      style={{ "--invoice-accent": style.accent_color || "var(--border-color-accent-strong)" } as React.CSSProperties}
    >
      <div className="flex flex-col gap-7 px-4 py-6 @xl:px-10 @xl:py-10">
        <header className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4">
            {style.logo ? (
              <img
                src={style.logo.startsWith(INLINE_PICTURE) ? style.logo : getFileURL(style.logo)}
                alt={style.name ?? content.seller.name}
                className="max-h-12 max-w-40 object-contain"
              />
            ) : (
              <span className="text-body-sm-semibold break-words text-primary">
                {style.name || content.seller.name}
              </span>
            )}
            {isDraft && (
              <span className="rounded-sm border border-subtle-1 px-2 py-0.5 text-caption-md-medium text-tertiary uppercase">
                {t("invoices.draft")}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-0.5">
            <h1 className="text-h4-semibold break-words text-primary">
              {t("invoices.document.title", { kind, number: content.number })}
            </h1>
            {content.corrects && (
              <p className="text-body-xs-regular text-tertiary">
                {t("invoices.document.for_invoice", {
                  number: content.corrects.number,
                  date: formatDay(content.corrects.date),
                })}
              </p>
            )}
          </div>
        </header>
        <div className="grid gap-6 @md:grid-cols-2">
          <Party label={t("invoices.document.from")} party={content.seller} />
          <Party label={t("invoices.document.to")} party={content.buyer} />
        </div>
        {slots.facts ?? <Facts content={content} />}
        <div className="flex flex-col gap-4">
          {slots.lines ?? <Lines content={content} />}
          <Totals content={content} />
        </div>
        {taxNotes.length > 0 && (
          <p className="text-body-xs-regular whitespace-pre-wrap text-secondary">{taxNotes.join("\n")}</p>
        )}
        {slots.note ??
          (content.note && (
            <p className="text-body-xs-regular break-words whitespace-pre-wrap text-secondary">{content.note}</p>
          ))}
        <Payment content={content} />
        {content.files.length > 0 && (
          <section className="flex flex-col items-start gap-1">
            <h2 className="text-body-sm-semibold text-primary">{t("invoices.document.files")}</h2>
            {content.files.map((file) =>
              onOpenFile ? (
                <Button
                  key={file.id}
                  variant="tertiary"
                  size="sm"
                  stretch="auto"
                  icon={<Icon icon={AttachOutline} />}
                  label={file.name}
                  aria-label={t("invoices.document.download", { name: file.name })}
                  onClick={() => onOpenFile(file)}
                />
              ) : (
                <span key={file.id} className="text-body-xs-regular break-words text-secondary">
                  {file.name}
                </span>
              )
            )}
          </section>
        )}
        <Hours content={content} />
        {style.footer && (
          <footer className="border-t border-subtle pt-3 text-caption-md-regular break-words whitespace-pre-wrap text-tertiary">
            {style.footer}
          </footer>
        )}
      </div>
    </article>
  );
}
