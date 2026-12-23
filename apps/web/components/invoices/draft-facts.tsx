/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TInvoicePayload } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { TextCell } from "@/components/budgets/lines/text-cell";
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { usePaymentDays } from "@/hooks/use-billing";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

function Fact(props: { label: string; error?: string; children: ReactNode }) {
  const { label, error, children } = props;
  // hooks
  const id = useId();

  return (
    <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-0.5">
      <span id={id} className="px-2 text-caption-md-regular text-tertiary">
        {label}
      </span>
      {children}
      {error && (
        <span role="alert" className="px-2 text-caption-md-regular text-danger-primary">
          {error}
        </span>
      )}
    </div>
  );
}

/** The dates and references of a draft, changed right on the document. */
export function DraftFacts({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [errors, setErrors] = useState<{ date?: string; due_date?: string }>({});
  // hooks
  const days = usePaymentDays(workspaceSlug, invoice.client_id);
  const { data: profile } = useUserProfile();
  const { t } = useTranslation();
  const formatDay = useDay();
  // derived values
  const isInvoice = invoice.kind === "invoice";
  const { period } = invoice.content;

  const update = (data: TInvoicePayload) =>
    save((version) => invoiceService.update(workspaceSlug, invoice.id, { ...data, version }, today()));

  const changeDay = async (field: "date" | "due_date", day: Date | null) => {
    const problem = getError(await update({ [field]: day ? toPayloadDate(day) : null }));
    setErrors((current) => ({ ...current, [field]: problem }));
  };

  const renderDay = (field: "date" | "due_date", label: string, placeholder: string) => (
    <Fact label={label} error={errors[field]}>
      <span className="[&_button]:max-w-full">
        <DateSelect
          variant="select-md"
          value={invoice[field] ? parseDay(invoice[field]) : null}
          onChange={(day) => void changeDay(field, day)}
          maxDate={field === "date" ? parseDay(today()) : undefined}
          minDate={field === "due_date" ? parseDay(invoice.date ?? today()) : undefined}
          weekStartsOn={profile?.start_of_the_week}
          placeholder={placeholder}
          icon={<CalendarOutline className="size-4" />}
          clearable
        />
      </span>
    </Fact>
  );

  const renderText = (field: "reference" | "po_number", label: string) => (
    <Fact label={label}>
      <span className="-mx-1">
        <TextCell
          label={label}
          shown={invoice[field]}
          typed={invoice[field]}
          placeholder={t("invoices.edit.add")}
          maxLength={100}
          onSave={(text) => update({ [field]: text })}
        />
      </span>
    </Fact>
  );

  return (
    <div className="grid gap-x-6 gap-y-4 @md:grid-cols-2">
      {renderDay("date", t("invoices.document.date"), t("invoices.edit.send_day"))}
      {isInvoice &&
        renderDay(
          "due_date",
          t("invoices.document.due"),
          days !== undefined ? t("invoices.edit.after_days", { count: days }) : t("invoices.edit.none")
        )}
      {renderText("reference", t("invoices.document.reference"))}
      {renderText("po_number", t("invoices.document.po_number"))}
      {period && (
        <Fact label={t("invoices.document.period")}>
          <span className="px-2 text-body-xs-regular text-secondary">
            {[...new Set([period.from, period.to])].map((day) => formatDay(day)).join(" – ")}
          </span>
        </Fact>
      )}
    </div>
  );
}
