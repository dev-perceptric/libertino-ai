/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Fragment, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TPriceUnit, TProposalLine, TProposalPlanPart, TProposalPrice } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { usePercent, useQuantity } from "@/components/invoices/helper";
// local imports
import { useMonths } from "../helper";

const HEAD = "py-2 text-caption-md-medium text-tertiary";
const CELL = "py-2.5 align-top text-body-sm-regular";
const AMOUNT = "pl-4 text-end tabular-nums";

type TWriter = {
  /** What the amount is made of, and how firm it is */
  note: (line: TProposalLine) => string[];
  amount: (line: TProposalLine) => string;
  openHours: string[];
  tax: string;
};

/** The words around the amounts. The PDF says the same. */
const useWriter = (price: TProposalPrice): TWriter => {
  const { currency, open_hours, tax } = price;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatPercent = usePercent();
  const { formatQuantity } = useQuantity();

  return useMemo(() => {
    const getTaxName = ({ name, percent }: NonNullable<typeof tax>): string =>
      // Many people put the percentage in the name already
      name.includes(percent) ? name : `${name} ${formatPercent(percent)}`;
    const perUnit = (amount: string, unit: TPriceUnit): string => {
      const written = formatMoney(amount, currency);
      return unit === "piece" ? written : t(`proposals.page.per_${unit}`, { price: written });
    };
    const firmness: Readonly<Record<TProposalLine["basis"], string>> = {
      hours: t("proposals.page.basis_hours"),
      up_to: t("proposals.page.up_to"),
      estimate: t("proposals.page.estimate"),
      fixed: "",
      included: "",
    };
    return {
      note: ({ basis, detail }) => {
        const isAsItComes = detail !== null && detail.quantity === null;
        const quantity =
          detail && detail.quantity !== null
            ? `${formatQuantity({ quantity: detail.quantity, unit: detail.unit, minutes: 0 })} × ${formatMoney(detail.price, currency)}`
            : "";
        const discount =
          detail && Number(detail.discount)
            ? t("proposals.page.less", { percent: formatPercent(detail.discount) })
            : "";
        return [
          [quantity, discount].filter(Boolean).join(", "),
          // Hours as they come have no amount to be sure of
          basis === "hours" && isAsItComes ? "" : firmness[basis],
        ].filter(Boolean);
      },
      amount: ({ basis, total, detail }) => {
        if (basis === "included") return t("proposals.page.is_included");
        if (total !== null) return formatMoney(total, currency);
        return detail ? perUnit(detail.price, detail.unit) : "";
      },
      openHours: open_hours.map(({ name, unit, price: amount, is_extra }) => {
        const text = t(is_extra ? "proposals.page.extra_hours" : "proposals.page.open_hours", {
          price: perUnit(amount, unit),
        });
        return name ? `${text} (${name})` : text;
      }),
      tax: tax ? getTaxName(tax) : "",
    };
  }, [t, formatMoney, formatPercent, formatQuantity, currency, open_hours, tax]);
};

/** The amounts come written out by the server. Nothing is added up here. */
function Sums({ price, taxName }: { price: TProposalPrice; taxName: string }) {
  const { subtotal, tax, total, in_all: inAll, months, currency, per } = price;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatMonths = useMonths();
  if (subtotal === null || total === null) return null;
  const label = (words: string): string => (per ? `${words}, ${t("proposals.page.per_month")}` : words);

  return (
    <tfoot>
      {tax && (
        <>
          <tr>
            <th scope="row" className={cn(CELL, "pt-4 pb-1 text-start text-secondary")}>
              {label(t("invoices.document.subtotal"))}
            </th>
            <td className={cn(CELL, AMOUNT, "pt-4 pb-1 whitespace-nowrap text-secondary")}>
              {formatMoney(subtotal, currency)}
            </td>
          </tr>
          <tr>
            <th scope="row" className={cn(CELL, "pt-1 text-start break-words text-secondary")}>
              {label(taxName)}
            </th>
            <td className={cn(CELL, AMOUNT, "pt-1 whitespace-nowrap text-secondary")}>
              {formatMoney(tax.amount, currency)}
            </td>
          </tr>
        </>
      )}
      <tr className="border-t-2 border-(--proposal-accent)">
        <th scope="row" className="pt-3 text-start align-top text-body-md-semibold text-primary">
          {t("proposals.page.total")}
        </th>
        <td className={cn(AMOUNT, "pt-3 align-top text-primary")}>
          <span className="block text-h5-semibold whitespace-nowrap">
            {per ? t("proposals.page.a_month", { amount: formatMoney(total, currency) }) : formatMoney(total, currency)}
          </span>
          {inAll && months && (
            <span className="block text-body-sm-regular text-tertiary">
              {t("proposals.page.for_months", {
                amount: formatMoney(inAll.total, currency),
                months: formatMonths(months),
              })}
            </span>
          )}
        </td>
      </tr>
    </tfoot>
  );
}

/** What's paid when: the parts of each line with a payment plan. */
function PlanTable({ plan, price }: { plan: TProposalPlanPart[]; price: TProposalPrice }) {
  const { currency, tax } = price;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDay = useDay();

  const getMoment = ({ on, milestone }: TProposalPlanPart): string => {
    if (on) return t("planned_invoices.plan.on", { date: formatDay(on) });
    return milestone ? t("planned_invoices.plan.after", { milestone }) : "";
  };

  return (
    <div className="flex flex-col gap-2 pt-4">
      <h3 className="text-body-md-semibold break-words text-primary">{t("proposals.page.plan")}</h3>
      <table className="w-full border-collapse">
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("invoices.document.description")}</th>
            <th scope="col">{t("invoices.document.amount")}</th>
          </tr>
        </thead>
        <tbody>
          {plan.map((part, index) => {
            const { line, text, amount } = part;
            const moment = getMoment(part);
            return (
              // oxlint-disable-next-line react/no-array-index-key -- parts have no id here, and stay in their order
              <Fragment key={index}>
                {line && line !== plan[index - 1]?.line && (
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={2}
                      className="pt-3 pb-1 text-start text-body-sm-semibold break-words text-primary"
                    >
                      {line}
                    </th>
                  </tr>
                )}
                <tr className="border-b border-subtle">
                  <td className={cn(CELL, "text-primary")}>
                    <span className="wrap-anywhere">{text}</span>
                    {moment && (
                      <span className="block text-caption-md-regular wrap-anywhere text-tertiary">{moment}</span>
                    )}
                  </td>
                  <td className={cn(CELL, AMOUNT, "whitespace-nowrap text-primary")}>
                    {formatMoney(amount, currency)}
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {/* The total above is with tax. Without any, the prices say so already */}
      {tax && Number(tax.amount) !== 0 && (
        <p className="text-body-xs-regular text-tertiary">{t("proposals.page.plan_without_tax")}</p>
      )}
    </div>
  );
}

/** What it costs: every line, a total for each section, or one total. And when it's paid. */
export function PriceTable({ price }: { price: TProposalPrice }) {
  const { sections = [], shows, tax, currency, plan } = price;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const write = useWriter(price);
  // derived values
  const notes = [...write.openHours, tax ? tax.note : t("proposals.page.without_tax")].filter(Boolean);
  const hasRows = sections.length > 0 && shows !== "total";

  return (
    <div className="flex flex-col gap-3">
      <table className="w-full border-collapse">
        {hasRows && (
          <thead>
            <tr className="border-b-2 border-(--proposal-accent)">
              <th scope="col" className={cn(HEAD, "text-start")}>
                {t("invoices.document.description")}
              </th>
              <th scope="col" className={cn(HEAD, AMOUNT)}>
                {t("invoices.document.amount")}
              </th>
            </tr>
          </thead>
        )}
        {shows === "sections" && (
          <tbody>
            {sections.map(({ name, total }, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- sections have no id here, and stay in their order
              <tr key={index} className="border-b border-subtle">
                <td className={cn(CELL, "break-words text-primary")}>{name || t("proposals.page.other")}</td>
                <td className={cn(CELL, AMOUNT, "whitespace-nowrap text-primary")}>
                  {total !== null && formatMoney(total, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        )}
        {shows === "lines" &&
          sections.map(({ name, lines = [] }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- sections have no id here, and stay in their order
            <tbody key={index}>
              {name && (
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={2}
                    className="pt-5 pb-1 text-start text-body-sm-semibold break-words text-primary"
                  >
                    {name}
                  </th>
                </tr>
              )}
              {lines.map((line, lineIndex) => (
                // oxlint-disable-next-line react/no-array-index-key -- the same goes for lines
                <tr key={lineIndex} className="border-b border-subtle">
                  <td className={cn(CELL, "text-primary")}>
                    <span className="break-words">{line.name}</span>
                    {write.note(line).map((note) => (
                      <span key={note} className="block text-caption-md-regular text-tertiary">
                        {note}
                      </span>
                    ))}
                  </td>
                  <td className={cn(CELL, AMOUNT, "text-primary")}>{write.amount(line)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        <Sums price={price} taxName={write.tax} />
      </table>
      {notes.length > 0 && (
        <p className="text-body-xs-regular break-words whitespace-pre-line text-tertiary">{notes.join("\n")}</p>
      )}
      {plan && plan.length > 0 && <PlanTable plan={plan} price={price} />}
    </div>
  );
}
