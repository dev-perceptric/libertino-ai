/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { useTranslation } from "@plane/i18n";
import type { TBillingSettings, TInvoiceContent, TTaxRate } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { parseDay, toPayloadDate, today } from "@/components/time-tracking/helper";

const HOURS = 24;
const HOUR_PRICE = 95;
const FIXED_PRICE = 1200;

type Props = {
  settings: TBillingSettings;
  /** The one on new lines, when there is one */
  rate: TTaxRate | undefined;
  currency: string;
  /** How it's going to be numbered */
  number: string;
};

/** An invoice with the workspace's own details and made-up work. */
const useSample = (props: Props): TInvoiceContent => {
  const { settings, rate, currency, number } = props;
  // hooks
  const { t } = useTranslation();
  // derived values
  const subtotal = HOURS * HOUR_PRICE + FIXED_PRICE;
  const tax = (subtotal * Number(rate?.percent ?? 0)) / 100;
  const day = today();
  const due = parseDay(day);
  due.setDate(due.getDate() + (settings.payment_days ?? 0));
  const line = { discount: "0.00", tax_percent: rate?.percent ?? null };

  return {
    kind: "invoice",
    number,
    date: day,
    due_date: toPayloadDate(due),
    language: settings.language,
    currency,
    seller: {
      name: settings.legal_name || settings.style.name,
      address: settings.address,
      tax_number: settings.tax_number,
      company_number: settings.company_number,
      bank: settings.bank ?? {},
    },
    buyer: {
      name: t("billing_settings.sample.client"),
      address: {
        line1: t("billing_settings.sample.street"),
        line2: "",
        postal_code: "",
        city: t("billing_settings.sample.city"),
        region: "",
        country: "",
      },
      tax_number: "",
      company_number: "",
    },
    reference: "",
    po_number: "",
    note: settings.note,
    period: null,
    corrects: null,
    lines: [
      {
        ...line,
        text: t("billing_settings.sample.line_hours"),
        minutes: HOURS * 60,
        quantity: String(HOURS),
        unit: "hour",
        price: String(HOUR_PRICE),
        amount: String(HOURS * HOUR_PRICE),
      },
      {
        ...line,
        text: t("billing_settings.sample.line_fixed"),
        minutes: 0,
        quantity: null,
        unit: "",
        price: null,
        amount: String(FIXED_PRICE),
      },
    ],
    subtotal: String(subtotal),
    taxes: rate
      ? [{ name: rate.name, percent: rate.percent, note: rate.note, subtotal: String(subtotal), amount: String(tax) }]
      : [],
    total: String(subtotal + tax),
    files: [],
    hours: null,
  };
};

/** The sample as it's printed, and as clients see it in the portal. */
export function InvoiceSample(props: Props) {
  const { settings } = props;
  // states
  const [view, setView] = useState("paper");
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const content = useSample(props);

  return (
    <Tabs variant="contained" stretch="auto" value={view} onValueChange={(value) => setView(String(value))}>
      <TabsList aria-label={t("billing_settings.sample.title")}>
        <Tab value="paper" label={t("billing_settings.wizard.on_paper")} />
        <Tab value="portal" label={t("billing_settings.wizard.in_portal")} />
      </TabsList>
      <TabsPanel value="paper">
        {/* Paper is white, also for someone who works in the dark */}
        <div data-theme="light" className="pt-4">
          <InvoiceDocument content={content} style={settings.style} />
        </div>
      </TabsPanel>
      <TabsPanel value="portal">
        <div className="mt-4 flex flex-col gap-4 rounded-lg border border-subtle bg-canvas p-3 sm:p-5">
          <div className="flex flex-col gap-0.5">
            <span className="text-body-xs-regular text-tertiary">{settings.style.name}</span>
            <span className="text-h4-semibold text-primary">
              {t("portal_invoices.to_pay_by", {
                amount: formatMoney(content.total, content.currency),
                date: formatDay(content.due_date ?? today()),
              })}
            </span>
          </div>
          <InvoiceDocument content={content} style={settings.style} />
        </div>
      </TabsPanel>
    </Tabs>
  );
}

export function SampleDialog(props: Props & { isOpen: boolean; onClose: () => void }) {
  const { isOpen, onClose, ...sample } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("billing_settings.sample.title")}</DialogTitle>
              <DialogDescription>{t("billing_settings.sample.description")}</DialogDescription>
            </DialogHeading>
          </DialogHeader>
          <DialogBody tabIndex={0}>
            <InvoiceSample {...sample} />
          </DialogBody>
        </DialogMain>
      </DialogContent>
    </Dialog>
  );
}
