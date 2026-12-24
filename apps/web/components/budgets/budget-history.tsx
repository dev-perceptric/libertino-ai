/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TActivityObject, TActivityValue, TBudgetDetail, TEvery, TRecordActivity } from "@plane/types";
// components
import { useActivityValue } from "@/components/record-activity/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { getIntlLocale, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useReloadHistory } from "@/hooks/use-record-activity";
// local imports
import { useDay, useMoney, useNumbers } from "./helper";
import { usePeriodName } from "./retainer/helper";
import { getPeriodOf } from "./retainer/period-name";

const LINE = "line_";
const PAYMENT_PLAN = "line_payment_plan";
/** How a retainer makes its invoices. */
const INVOICING_FIELDS = ["bills_at", "bills_as", "bills_from", "approval_wait_days"] as const;

const BUDGET_FIELDS = [
  "name",
  "client",
  "project",
  "owner",
  "currency",
  "starts_on",
  "ends_on",
  "po_number",
  "note",
  "state",
  "paused_from",
  "paused_until",
  "is_first_by_day",
  "closes_after_days",
  "warn_first",
  "warn_second",
  "client_sees",
  "client_sees_names",
  "client_sees_notes",
  "tells_client",
  "period",
  "section",
  "section_text",
  "line",
  "moved_time",
  "finished_on",
  "nothing_more_on",
  "nothing_more_note",
  "client_sees_planned_hours",
] as const;

const LINE_FIELDS = [
  "name",
  "text",
  "section",
  "kind",
  "billing",
  "has_ceiling",
  "quantity",
  "unit",
  "price",
  "discount",
  "planned_minutes",
  "when_used_up",
  "unused",
  "unused_lasts",
  "extra",
  "is_closed",
  "correction",
  "correction_note",
] as const;

/** The line or section a value is about. */
const getSubject = (value: TActivityValue): TActivityObject | undefined =>
  value && typeof value === "object" && !Array.isArray(value) && "name" in value ? value : undefined;

/** What went along to another line. */
type TMoved = { entries: number; minutes: number; expenses: number };

type TWrite = (value: TActivityValue) => string;

/** Who changed what on this budget and its lines, the newest first. */
export function BudgetHistory(props: { workspaceSlug: string; budget: TBudgetDetail }) {
  const { workspaceSlug, budget } = props;
  const every: TEvery = budget.every || "month";
  // refs
  const seen = useRef(budget);
  // hooks
  const reload = useReloadHistory(workspaceSlug, "budget", budget.id);
  const { t, currentLocale } = useTranslation();
  const locale = getIntlLocale(currentLocale);
  const showValue = useActivityValue();
  const formatDuration = useDuration();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const { write } = useNumbers();
  const getPeriodName = usePeriodName();

  // Something was saved while the list is on screen
  useEffect(() => {
    if (seen.current === budget) return;
    seen.current = budget;
    void reload();
  }, [budget, reload]);

  const getMonth = (day: string) => getPeriodName(getPeriodOf(day, every), every, true);
  const isInHours = (id: string | undefined) => budget.lines.some((line) => line.id === id && line.unit === "hour");

  const getLabel = (field: string, { old, new: next }: TRecordActivity) => {
    const subject = getSubject(next) ?? getSubject(old);
    const name = subject?.name ?? "";
    if (field === PAYMENT_PLAN) return t("payments.history.line_payment_plan", { line: name });
    const invoicing = INVOICING_FIELDS.find((item) => item === field);
    if (invoicing) return t(`payments.history.${invoicing}`);
    if (!field.startsWith(LINE)) {
      const known = BUDGET_FIELDS.find((item) => item === field) ?? "other";
      return t(`budget_history.budget.${known}`, { name, every });
    }
    const known = LINE_FIELDS.find((item) => `${LINE}${item}` === field);
    if (!known) return t("budget_history.budget.other");
    const month = subject?.month;
    if (known === "correction" || known === "correction_note")
      return t(`budget_history.line.${known}`, { name, period: month ? getMonth(month) : "" });
    const isHours = known === "quantity" && isInHours(subject?.id);
    const label = t(`budget_history.line.${isHours ? "quantity_hours" : known}`, { name });
    return month ? t("budget_history.from_month", { field: label, period: getMonth(month) }) : label;
  };

  const asDuration: TWrite = (value) => formatDuration(Math.round(Number(value)));
  const asPercent: TWrite = (value) => t("budget_history.percent", { number: write(String(value)) || "0" });
  /** Values that are more than the text or number they're saved as. The rest reads fine by itself. */
  const budgetValues: Record<string, TWrite> = {
    nothing_more_on: (value) => t("budget_history.nothing_more", { date: formatDay(String(value)) }),
    state: (value) => t(`budgets.list.${value === "finished" ? "finished" : "active"}`),
    closes_after_days: (value) => t("budget_history.days", { count: Number(value) }),
    warn_first: asPercent,
    warn_second: asPercent,
    client_sees: (value) => t(`budget_limits.client.row_${value as "nothing" | "hours" | "money"}`),
    bills_at: (value) =>
      t(value === "end" ? "planned_invoices.retainer.at_end" : "planned_invoices.retainer.at_start", { every }),
    bills_as: (value) => t(value === "send" ? "planned_invoices.retainer.send" : "planned_invoices.retainer.draft"),
    bills_from: (value) => getMonth(String(value)),
    approval_wait_days: (value) => t("budget_history.days", { count: Number(value) }),
    period: (value) =>
      value && typeof value === "object" && "starts_on" in value ? getPeriodName(value, every) : showValue(value),
  };
  const lineValues: Record<string, TWrite> = {
    billing: (value) => t(`budgets.billing.${value as "hours"}`),
    unit: (value) => t(`budgets.unit.${value as "hour"}`),
    price: (value) => formatMoney(String(value), budget.currency),
    discount: asPercent,
    planned_minutes: asDuration,
    correction: asDuration,
    when_used_up: (value) => t(`budget_limits.when.${value as "tell"}`),
    unused: (value) => t(`retainers.rules.${value as "end"}`),
    unused_lasts: (value) => t("retainers.rules.lasts_count", { every, count: Number(value) }),
    extra: (value) => t(`retainers.rules.${value as "billed"}`, { every }),
    is_closed: (value) => t(value ? "budget_history.closed" : "budget_history.open"),
  };

  const formatValue = (field: string, value: TActivityValue) => {
    if (value === null || value === "") return undefined;
    if (!field.startsWith(LINE)) {
      const subject = getSubject(value);
      // The text of a section, whose name is in the label
      if (field === "section_text") return showValue(subject?.value ?? null);
      return budgetValues[field]?.(value);
    }
    const subject = getSubject(value);
    const own = subject?.value ?? null;
    if (own === null || own === "") return showValue(null);
    const name = field.slice(LINE.length);
    if (name === "quantity")
      return isInHours(subject?.id) ? formatDuration(Math.round(Number(own) * 60)) : write(String(own));
    return (lineValues[name] ?? showValue)(own);
  };

  /** Something that came or went. It has no value from before to compare with. */
  const describe = (name: string, { field, old, new: next }: TRecordActivity) => {
    const subject = getSubject(next) ?? getSubject(old);
    if (!subject) return undefined;
    const line = subject.name ?? "";
    if (field === "line" && !(old && next))
      return t(next ? "budget_history.line_added" : "budget_history.line_removed", { name, line });
    const moved = field === "moved_time" ? (subject.value as unknown as TMoved | undefined) : undefined;
    if (!moved) return undefined;
    const { entries, minutes, expenses } = moved;
    const things = [
      ...(entries ? [t("budget_history.moved_entries", { count: entries, hours: formatDuration(minutes) })] : []),
      ...(expenses ? [t("budget_history.moved_expenses", { count: expenses })] : []),
    ];
    return t("budget_history.moved", { name, line, things: new Intl.ListFormat(locale).format(things) });
  };

  return (
    <RecordActivityList
      workspaceSlug={workspaceSlug}
      recordType="budget"
      recordId={budget.id}
      fieldLabel={getLabel}
      formatValue={formatValue}
      describe={describe}
    />
  );
}
