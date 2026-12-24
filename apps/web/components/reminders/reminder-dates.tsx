/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TInvoice } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
// hooks
import { useReminderPreview } from "@/hooks/use-reminders";

type Props = { workspaceSlug: string; invoice: TInvoice; date: string; dueDate: string | null };

/** On which days a client hears from us when an invoice isn't paid. It follows the dates in the window. */
export function ReminderDates({ workspaceSlug, invoice, date, dueDate }: Props) {
  // hooks
  const { data } = useReminderPreview(workspaceSlug, invoice, date, dueDate);
  const { t } = useTranslation();
  const formatDay = useDay();
  if (!data) return null;

  const getText = (): string => {
    if (!data.gets_reminders) return t("invoice_reminders.send.none", { client: invoice.client_name });
    if (!data.reminders.length) return t("invoice_reminders.send.all_passed");
    return t("invoice_reminders.send.planned", {
      dates: data.reminders.map(({ on }) => formatDay(on, true)).join(", "),
    });
  };

  return (
    <p aria-live="polite" className="text-body-xs-regular text-secondary">
      {getText()}
    </p>
  );
}
