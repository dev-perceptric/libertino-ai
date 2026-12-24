/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { HideOutline, ShowOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type {
  TClientReportBudget,
  TClientReportContent,
  TClientReportInvoice,
  TClientReportItem,
  TClientReportLine,
  TClientReportPart,
} from "@plane/types";
import { cn } from "@plane/utils";
// components
import { BudgetBar } from "@/components/budgets/budget-bar";
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalInvoiceBadge, useInvoiceName } from "@/components/client-portal/portal/invoice-row";
import { useSpanName } from "@/components/reports/span-name";
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { getHideKey } from "./helper";

type TShared = {
  /** Where an item opens, for a client who can still open it. */
  getItemPath?: (itemId: string) => string | undefined;
  /** Hides an item or shows it again. Only while someone writes the report. */
  onToggle?: (key: string) => void;
};

type TRowProps = TShared & {
  part: TClientReportPart;
  row: { id: string; name: string; is_hidden?: boolean };
  href?: string;
  details: (string | null | undefined | false)[];
  aside?: ReactNode;
  children?: ReactNode;
};

const LINK =
  "rounded-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong print:no-underline";

/** One thing in the report. In a draft an eye hides it, and what's hidden stays there in grey. */
function ReportRow(props: TRowProps) {
  const { part, row, href, details, aside, onToggle, children } = props;
  // hooks
  const { t } = useTranslation();
  // derived values
  const { is_hidden: isHidden = false } = row;
  const about = details.filter(Boolean).join(" · ");

  return (
    <li className="flex break-inside-avoid items-start gap-2 py-3">
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-3",
          // Someone still reads it to decide, so it's grey and not see-through
          isHidden && "**:text-tertiary!"
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
            <span className={cn("text-body-sm-medium break-words text-primary", isHidden && "line-through")}>
              {href ? (
                <Link href={href} className={LINK}>
                  {row.name}
                </Link>
              ) : (
                row.name
              )}
            </span>
            {about && <span className="text-caption-md-regular break-words text-tertiary">{about}</span>}
          </div>
          {aside}
        </div>
        {children}
      </div>
      {onToggle && (
        <IconButton
          variant="ghost"
          size="sm"
          aria-pressed={isHidden}
          aria-label={t("client_reports.editor.hide_item", { name: row.name })}
          icon={<Icon icon={isHidden ? HideOutline : ShowOutline} />}
          onClick={() => onToggle(getHideKey(part, row.id))}
        />
      )}
    </li>
  );
}

type TWorkPart = Extract<TClientReportPart, { items: TClientReportItem[] }>;

function WorkRows({ part, ...shared }: TShared & { part: TWorkPart }) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();

  const getWhen = ({ date, is_done: isDone }: TClientReportItem): string | null => {
    if (!date) return null;
    const words: Record<TWorkPart["key"], string> = {
      done: "finished_on",
      coming: "due_on",
      reviews: "asked_on",
      milestones: isDone ? "reached_on" : "due_on",
    };
    return t(`client_reports.body.${words[part.key]}`, { date: formatDay(date) });
  };

  return part.items.map((item) => (
    <ReportRow
      key={item.id}
      {...shared}
      part={part}
      row={item}
      // A milestone has no page of its own
      href={part.key === "milestones" ? undefined : shared.getItemPath?.(item.id)}
      details={[item.project, getWhen(item)]}
      aside={
        (item.status && (
          <Badge
            variant={item.status === "in_progress" ? "info" : "neutral"}
            size="sm"
            label={t(`client_reports.body.${item.status}`)}
          />
        )) ||
        (item.is_done && <Badge variant="success" size="sm" label={t("client_reports.body.reached")} />)
      }
    />
  ));
}

function HoursLine({ line, currency, isMonth }: { line: TClientReportLine; currency?: string; isMonth: boolean }) {
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  // derived values
  const { name, billing, used_minutes: used = 0, available_minutes: available, left_minutes: left, money } = line;
  const { used_so_far_minutes: soFar = used, extra_minutes: extra } = line;
  const isHours = billing === "hours";
  const amount = (value: string | null | undefined) => (value && currency ? formatMoney(value, currency) : undefined);
  const [agreed, invoiced] = [amount(money?.agreed), amount(money?.invoiced)];
  // What's used of an amount says more than the amount alone
  const [usedAmount, leftAmount] = agreed ? [amount(money?.used), amount(money?.left)] : [];

  const getHours = () => {
    if (typeof available !== "number") return [t("client_reports.body.so_far", { used: formatDuration(soFar) })];
    return [
      t(`client_reports.body.${isMonth ? "used_of" : "used_so_far"}`, {
        used: formatDuration(soFar),
        total: formatDuration(Math.max(0, available)),
      }),
      typeof left === "number" &&
        (left > 0 ? t("client_reports.body.left", { left: formatDuration(left) }) : t("client_reports.body.used_up")),
      Boolean(extra) && t("client_reports.body.extra", { extra: formatDuration(extra ?? 0) }),
    ];
  };
  const amounts = [
    usedAmount
      ? t("client_reports.body.used_of", { used: usedAmount, total: agreed })
      : agreed && t("client_reports.body.agreed", { amount: agreed }),
    leftAmount && t("client_reports.body.left", { left: leftAmount }),
    invoiced && t("client_reports.body.invoiced", { amount: invoiced }),
  ].filter(Boolean);
  const hours = isHours ? getHours().filter(Boolean).join(" · ") : t("client_reports.body.fixed");

  return (
    <li className="flex break-inside-avoid flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="min-w-0 text-body-xs-medium break-words text-secondary">{name}</span>
        {isHours && (
          <span className="shrink-0 text-body-xs-medium text-primary tabular-nums">
            {formatDuration(used)}{" "}
            <span className="text-caption-md-regular text-tertiary">{t("client_reports.body.this_period")}</span>
          </span>
        )}
      </div>
      {isHours && typeof available === "number" && (
        <BudgetBar used={soFar + (extra ?? 0)} total={available} label={`${name}: ${hours}`} />
      )}
      <span className="flex flex-col gap-0.5 text-caption-md-regular text-tertiary tabular-nums">
        <span>{hours}</span>
        {amounts.length > 0 && <span>{amounts.join(" · ")}</span>}
      </span>
    </li>
  );
}

type THoursPart = Extract<TClientReportPart, { key: "hours" }>;

/** A retainer has a row for each of its months. */
const getBudgetKey = ({ id, first }: TClientReportBudget) => `${id}:${first ?? ""}`;

function HoursRows({ part, ...shared }: TShared & { part: THoursPart }) {
  // hooks
  const getSpanName = useSpanName();

  return part.budgets.map((budget) => (
    <ReportRow
      key={getBudgetKey(budget)}
      {...shared}
      part={part}
      row={budget}
      details={[budget.first && budget.last && getSpanName(budget.first, budget.last)]}
    >
      <ul className="flex flex-col gap-4">
        {budget.lines.map((line, index) => (
          // Two lines can have the same name, and nothing moves while someone reads
          // eslint-disable-next-line react/no-array-index-key
          <HoursLine key={index} line={line} currency={budget.currency} isMonth={Boolean(budget.first)} />
        ))}
      </ul>
    </ReportRow>
  ));
}

type TInvoicesPart = Extract<TClientReportPart, { items: TClientReportInvoice[] }>;

function InvoiceRows({ part, ...shared }: TShared & { part: TInvoicesPart }) {
  // hooks
  const { t } = useTranslation();
  const getName = useInvoiceName();
  const formatDay = useDay();
  const formatMoney = useMoney();

  return part.items.map((invoice) => {
    const { id, date, due_date, currency, total, still_to_pay: toPay, state = null, corrects_number } = invoice;
    const isLess = Number(toPay) > 0 && Number(toPay) !== Number(total);
    return (
      <ReportRow
        key={id}
        {...shared}
        part={part}
        row={{ id, name: getName(invoice), is_hidden: invoice.is_hidden }}
        details={[
          formatDay(date),
          corrects_number && t("portal_invoices.for_invoice", { number: corrects_number }),
          state !== "paid" && due_date && t("portal_invoices.pay_by", { date: formatDay(due_date) }),
        ]}
        aside={
          <span className="flex shrink-0 items-center gap-3">
            <PortalInvoiceBadge
              invoice={{
                state,
                still_to_pay: toPay ?? null,
                on_its_way: invoice.on_its_way ?? null,
                is_on_hold: invoice.is_on_hold ?? false,
                is_overdue: false,
              }}
            />
            <span className="flex flex-col items-end tabular-nums">
              <span className="text-body-sm-medium whitespace-nowrap text-primary">{formatMoney(total, currency)}</span>
              {isLess && toPay && (
                <span className="text-caption-md-regular whitespace-nowrap text-tertiary">
                  {t("portal_invoices.to_pay", { amount: formatMoney(toPay, currency) })}
                </span>
              )}
            </span>
          </span>
        }
      />
    );
  });
}

function PartRows({ part, ...shared }: TShared & { part: TClientReportPart }) {
  if (part.key === "hours") return <HoursRows part={part} {...shared} />;
  if (part.key === "invoices") return <InvoiceRows part={part} {...shared} />;
  return <WorkRows part={part} {...shared} />;
}

/** Finished work and milestones have their own dates. */
const ABOUT_NOW: ReadonlySet<TClientReportPart["key"]> = new Set(["coming", "reviews", "hours", "invoices"]);

type Props = TShared & {
  content: TClientReportContent;
  /** The logo of the agency */
  logo: ReactNode;
  /** The day it was made. What's coming, hours and invoices are about that day, whatever the period. */
  asOf: string | undefined;
  /** In place of the text, while someone writes it. */
  textField?: ReactNode;
  /** Said when there are no parts. */
  empty?: string;
};

/** A report for a client, the same for the client, in a draft and for the team afterwards. */
export function ReportBody(props: Props) {
  const { content, logo, asOf, textField, empty, ...shared } = props;
  const { agency, client, first_day: first, last_day: last, text, parts } = content;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const getSpanName = useSpanName();

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <header className="flex flex-col gap-6">
        <span className="flex min-w-0 items-center gap-2">
          {logo}
          <span className="min-w-0 text-body-sm-medium break-words text-secondary">{agency}</span>
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="text-h2-semibold break-words text-primary">{getSpanName(first, last)}</h1>
          <p className="text-body-sm-regular break-words text-tertiary">{t("client_reports.body.for", { client })}</p>
        </div>
      </header>
      {textField ??
        (text && <p className="text-body-md-regular wrap-anywhere whitespace-pre-wrap text-primary">{text}</p>)}
      {parts.map((part) => (
        <section key={part.key} className="flex flex-col gap-1">
          <h2 className="break-after-avoid text-body-md-semibold text-primary">
            {t(`client_reports.part.${part.key}`)}
          </h2>
          {ABOUT_NOW.has(part.key) && asOf && (
            <p className="text-caption-md-regular text-tertiary">
              {t("client_reports.body.as_of", { date: formatDay(asOf) })}
            </p>
          )}
          <ul className="flex flex-col divide-y divide-subtle">
            <PartRows part={part} {...shared} />
          </ul>
          {"more" in part && Boolean(part.more) && (
            <p className="text-body-xs-regular text-tertiary">
              {t("client_reports.body.more", { count: part.more ?? 0 })}
            </p>
          )}
        </section>
      ))}
      {!parts.length && empty && <p className="text-body-sm-regular text-tertiary">{empty}</p>}
    </article>
  );
}
