/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Badge } from "@makeplane/propel/components/badge";
import { PieOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TPortalBudget, TPortalBudgetLine } from "@plane/types";
import { cn, renderFormattedDate } from "@plane/utils";
// components
import { Answer } from "@/components/budgets/answer";
import { BudgetBar } from "@/components/budgets/budget-bar";
import { useMoney } from "@/components/budgets/helper";
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { MonthSwitch } from "@/components/budgets/retainer/month-switch";
import { MonthsChart } from "@/components/budgets/retainer/months-chart";
import { hasHours } from "@/components/budgets/retainer/terms";
import { addDays, getPeriodOf } from "@/components/budgets/retainer/period-name";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { PageHead } from "@/components/core/page-title";
import { getIntlLocale, today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { useBudgetAnswer } from "./budget-card";
import { PortalBudgetHours } from "./budget-hours";
import { portalService, usePortal } from "./context";
import { PortalHeader } from "./header";

const NOT_FOUND = 404;

type TBudgetError = { status?: number } | undefined;

function BudgetLoader() {
  return (
    <Loader className="flex flex-col gap-4">
      <Loader.Item height="32px" width="50%" />
      <Loader.Item height="120px" width="100%" />
      <Loader.Item height="48px" width="100%" />
      <Loader.Item height="48px" width="100%" />
    </Loader>
  );
}

/** What's left, and why it's that many. */
function BudgetAnswer(props: { budget: TPortalBudget }) {
  const { hours, period, every } = props.budget;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const getPeriodName = usePeriodName();
  const getAnswer = useBudgetAnswer();
  // derived values
  const answer = getAnswer(props.budget);
  if (!answer) return null;

  const getOwn = () => {
    // Without hours from other months, all of them are this month's
    if (!hours || !period || !every || hours.agreed_minutes === null || !hours.rolled_minutes) return undefined;
    const values = { hours: formatDuration(hours.agreed_minutes) };
    const day = today();
    const own =
      period.starts_on <= day && day <= period.ends_on
        ? t("retainers.answer.own_current", { ...values, every })
        : t("retainers.answer.own", { ...values, period: getPeriodName(period, every, true) });
    const rolled = t(hours.rolled_minutes < 0 ? "portal_budget.rolled_less" : "portal_budget.rolled", {
      hours: formatDuration(Math.abs(hours.rolled_minutes)),
    });
    return `${own} ${rolled}`;
  };
  const getExtra = () => {
    if (!hours?.extra_minutes) return undefined;
    const values = { hours: formatDuration(hours.extra_minutes) };
    if (hours.extra !== "from_next" || !period || !every) return t("portal_budget.extra", values);
    const next = getPeriodOf(addDays(period.ends_on, 1), every);
    return t("portal_budget.from_next", { ...values, period: getPeriodName(next, every, true) });
  };
  const available = hours?.available_minutes ?? null;

  return (
    <Answer
      title={answer}
      notes={
        available === null || !hours
          ? []
          : [
              t("portal_budget.used_of", {
                used: formatDuration(hours.used_minutes),
                total: formatDuration(Math.max(0, available)),
              }),
              getOwn(),
              getExtra(),
              hours.used_open_minutes > 0 &&
                t("portal_budget.used_open", { hours: formatDuration(hours.used_open_minutes) }),
            ]
      }
    >
      {available !== null && hours && (
        <BudgetBar size="md" used={hours.used_minutes} total={available} label={answer} />
      )}
    </Answer>
  );
}

/** What was agreed, line by line, with amounts for people who handle invoices. */
function AgreedLines(props: { budget: TPortalBudget }) {
  const { lines, period, every, currency, money, is_paused } = props.budget;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getPeriodName = usePeriodName();
  if (lines.length === 0) return null;

  const getDetails = (line: TPortalBudgetLine) => {
    if (line.billing !== "hours") {
      if (line.billing === "cost") return t("budget_actions.client.costs");
      return line.money ? undefined : t("portal_budget.fixed");
    }
    const { available_minutes: available, used_minutes: used = 0, left_minutes: left = 0 } = line;
    if (available == null) return t("portal_budget.so_far", { hours: formatDuration(used) });
    const isUsedUp = (left ?? 0) <= 0;
    const extra = line.extra_minutes ?? 0;
    return [
      t("portal_budget.used_of", { used: formatDuration(used), total: formatDuration(Math.max(0, available)) }),
      isUsedUp && t("portal_budget.line_used_up"),
      // In a pause the hours of the last month can't be used anymore
      !isUsedUp &&
        !(is_paused && !period?.next_id) &&
        t("portal_budget.line_left", { hours: formatDuration(left ?? 0) }),
      extra > 0 && t("portal_budget.extra", { hours: formatDuration(extra) }),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const renderAmount = (amount: string | null | undefined) =>
    currency && amount ? (
      <span className="shrink-0 text-body-sm-medium text-primary tabular-nums">{formatMoney(amount, currency)}</span>
    ) : null;
  const extras = money
    ? [
        { label: t("portal_budget.extra_amount"), amount: money.extra },
        { label: t("portal_budget.extra_expenses"), amount: money.expenses },
      ].filter(({ amount }) => Number(amount) > 0)
    : [];
  const sums = money && [
    ...extras,
    ...(extras.length > 0 || lines.length > 1 ? [{ label: t("portal_budget.total"), amount: money.total }] : []),
  ];

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-md-semibold text-primary">
        {period
          ? t("portal_budget.agreed_for", { period: getPeriodName(period, every, true) })
          : t("portal_budget.agreed")}
      </h2>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {lines.map((line, index) => {
          const details = getDetails(line);
          return (
            // Two lines can have the same name, and the order only changes with new data
            // eslint-disable-next-line react/no-array-index-key
            <li key={`${index}-${line.name}`} className="flex items-start justify-between gap-4 px-4 py-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-body-sm-medium break-words text-primary">{line.name}</span>
                {details && <span className="text-caption-md-regular text-tertiary tabular-nums">{details}</span>}
              </span>
              {renderAmount(line.money?.agreed ?? line.money?.used)}
            </li>
          );
        })}
        {sums?.map(({ label, amount }) => (
          <li key={label} className="flex items-start justify-between gap-4 px-4 py-3">
            <span className="text-body-sm-regular text-secondary">{label}</span>
            {renderAmount(amount)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Receipts the team shares, for people who handle invoices. */
function Receipts(props: { budget: TPortalBudget }) {
  const { id, receipts } = props.budget;
  // hooks
  const { slug, getFileUrl } = usePortal();
  const { t } = useTranslation();
  if (!receipts?.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-md-semibold text-primary">{t("budget_actions.client.receipts")}</h2>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {receipts.map((receipt) => (
          <li key={receipt.id} className="flex items-center justify-between gap-4 px-4 py-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-body-sm-medium break-words text-primary">{receipt.text}</span>
              <span className="text-caption-md-regular text-tertiary">{renderFormattedDate(receipt.date)}</span>
            </span>
            <AnchorButton
              variant="secondary"
              size="sm"
              label={t("budget_actions.client.open")}
              aria-label={t("budget_actions.client.open_receipt", { name: receipt.text })}
              external
              href={getFileUrl(portalService.receiptPath(slug, id, receipt.id), true)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One budget as the client reads it: what's left, what was agreed, and what the hours went to. */
export function PortalBudgetPage(props: { budgetId: string; isOnly?: boolean }) {
  const { budgetId, isOnly } = props;
  // states
  const [periodId, setPeriodId] = useState<string | undefined>();
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t, currentLocale } = useTranslation();
  const { data, error, isLoading, mutate } = useSWR<TPortalBudget, TBudgetError>(
    `PORTAL_BUDGET_${budgetId}_${periodId ?? ""}_${preview ?? ""}`,
    () => portalService.budget(slug, budgetId, periodId, preview),
    { keepPreviousData: true, shouldRetryOnError: (e) => e?.status !== NOT_FOUND }
  );
  // derived values
  const isMissing = error?.status === NOT_FOUND;
  // What was read before goes away too
  const budget = isMissing ? undefined : data;
  const title = t(isOnly ? "portal_budget.title" : "portal_budget.title_many");

  // The month can be gone while the budget is still there
  useEffect(() => {
    if (isMissing && periodId) setPeriodId(undefined);
  }, [isMissing, periodId]);

  const renderContent = () => {
    if (isMissing && !periodId)
      return (
        <EmptyStateCompact
          assetKey="estimate"
          title={t("portal_budget.gone")}
          description={t("portal_budget.gone_description")}
          customButton={
            <div className="flex justify-center">
              <AnchorButton
                variant="secondary"
                size="md"
                label={t("portal_budget.back")}
                render={<Link href={getPath()} />}
              />
            </div>
          }
          rootClassName="py-10"
        />
      );
    if (budget) {
      const { every, period, periods } = budget;
      const updated = new Intl.DateTimeFormat(getIntlLocale(currentLocale), {
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(budget.updated_at));
      return (
        <div className="flex flex-col gap-8">
          <header className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="min-w-0 text-h4-semibold break-words text-primary">{budget.name}</h1>
              {budget.is_finished && <Badge variant="neutral" size="sm" label={t("portal_budget.finished")} />}
            </div>
            {portal.companies.length > 1 && <p className="text-body-sm-regular text-tertiary">{budget.company_name}</p>}
          </header>
          <div
            aria-busy={isLoading}
            className={cn(
              "flex flex-col gap-8 transition-opacity motion-reduce:transition-none",
              isLoading && "opacity-60"
            )}
          >
            <div className="flex flex-col gap-3">
              {every && period && periods && (
                <MonthSwitch period={period} every={every} periods={periods} onShow={setPeriodId} />
              )}
              <BudgetAnswer budget={budget} />
            </div>
            {every && period && periods && periods.length > 1 && budget.hours && hasHours(periods) && (
              <MonthsChart
                title={t("portal_budget.months")}
                periods={periods}
                every={every}
                shownId={period.id}
                onShow={setPeriodId}
              />
            )}
            <AgreedLines budget={budget} />
            <Receipts budget={budget} />
            {budget.hours && <PortalBudgetHours key={period?.id ?? ""} budget={budget} />}
          </div>
          <p className="text-caption-md-regular text-tertiary">{t("portal_budget.updated", { date: updated })}</p>
        </div>
      );
    }
    if (error && !isMissing) return <LoadErrorRow title={t("portal_budget.failed")} onRetry={() => void mutate()} />;
    return <BudgetLoader />;
  };

  return (
    <>
      <PageHead title={budget?.name ?? `${portal.name} - ${title}`} />
      <PortalHeader
        icon={<PieOutline className="size-4 text-tertiary" />}
        label={title}
        href={isOnly ? undefined : getPath("budget")}
        current={isOnly ? undefined : budget?.name}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
        <div className="mx-auto w-full max-w-[750px]">{renderContent()}</div>
      </div>
    </>
  );
}
