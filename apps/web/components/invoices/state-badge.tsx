/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceRow, TInvoiceState } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { daysUntil } from "@/components/project-overview/helper";

const VARIANTS: Record<TInvoiceState, BadgeProps["variant"]> = {
  draft: "neutral",
  scheduled: "info",
  sent: "info",
  partly_paid: "warning",
  paid: "success",
  credited: "neutral",
};

type Props = { invoice: Pick<TInvoiceRow, "state" | "is_overdue" | "due_date" | "send_on"> };

/** Where an invoice stands. One that's late says how late. */
export function InvoiceStateBadge({ invoice }: Props) {
  const { state, is_overdue, due_date, send_on } = invoice;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();

  if (is_overdue && due_date)
    return <Badge variant="danger" size="sm" label={t("invoices.state.late", { count: -daysUntil(due_date) })} />;
  return (
    <Badge
      variant={VARIANTS[state]}
      size="sm"
      label={
        state === "scheduled"
          ? t("invoices.state.scheduled", { date: send_on ? formatDay(send_on, true) : "" })
          : t(`invoices.state.${state}`)
      }
    />
  );
}
