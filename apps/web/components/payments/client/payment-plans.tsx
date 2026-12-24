/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TClientPaymentPlan } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { usePortal } from "@/components/client-portal/portal/context";
import { portalInvoiceService } from "@/components/client-portal/portal/invoice-row";

type TPart = TClientPaymentPlan["parts"][number];

/** What this client pays when, for fixed prices in parts. Nothing without a plan. */
export function PortalPaymentPlans() {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const { data } = useSWR(`PORTAL_PAYMENT_PLANS_${slug}_${preview ?? ""}`, () =>
    portalInvoiceService.plans(slug, preview)
  );
  if (!data?.results.length) return null;

  const getMoment = ({ is_paid, invoice_id, on, milestone }: TPart): string => {
    if (is_paid) return t("payments.plan.paid");
    if (invoice_id) return t("payments.plan.invoiced");
    if (on) return t("payments.plan.on", { date: formatDay(on) });
    return milestone ? t("payments.plan.milestone", { milestone }) : t("payments.plan.later");
  };

  return (
    <>
      {data.results.map((plan, index) => (
        // A budget can have two of them, and nothing else tells them apart
        // eslint-disable-next-line react/no-array-index-key
        <section key={`${plan.budget_name}-${index}`} className="flex w-full flex-col gap-2">
          <h2 className="text-body-sm-semibold text-tertiary">
            {[t("payments.plan.title"), plan.budget_name, portal.companies.length > 1 && plan.client_name]
              .filter(Boolean)
              .join(" · ")}
          </h2>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {plan.parts.map((part, position) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={`${part.text}-${position}`} className="flex items-start justify-between gap-4 px-4 py-3">
                <span className="flex min-w-0 flex-col gap-0.5">
                  {part.invoice_id ? (
                    <Link
                      href={getPath(`invoices/${part.invoice_id}`)}
                      className="w-fit rounded-xs text-body-sm-medium break-words text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                    >
                      {part.text}
                    </Link>
                  ) : (
                    <span className="text-body-sm-medium break-words text-primary">{part.text}</span>
                  )}
                  <span className="text-caption-md-regular break-words text-tertiary">{getMoment(part)}</span>
                </span>
                <span className="shrink-0 text-body-sm-medium text-primary tabular-nums">
                  {formatMoney(part.amount, plan.currency)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
