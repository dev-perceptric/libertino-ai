/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TInvoiceStyle } from "./invoice";

export type TBillingAddress = {
  line1: string;
  line2: string;
  postal_code: string;
  city: string;
  region: string;
  /** Two letters, such as NL */
  country: string;
};

/** Fields that are empty aren't in it. */
export type TBankDetails = Partial<
  Record<"holder" | "bank_name" | "iban" | "bic" | "account_number" | "bank_code" | "note", string>
>;

/** What we still have to fill in before an invoice can go out. */
export type TBillingMissing = "legal_name" | "address" | "bank" | "payment_days" | "tax" | "tax_number";

export type TBillingSettings = {
  legal_name: string;
  address: TBillingAddress;
  tax_number: string;
  company_number: string;
  /** Empty until someone picks it */
  payment_days: number | null;
  /** They told us if they add tax, or have a tax rate */
  answered_tax: boolean;
  /** The language of invoices, unless a client has their own */
  language: string;
  names_people: boolean;
  note: string;
  email_text: string;
  /** Only for admins */
  bank?: TBankDetails;
  missing: TBillingMissing[];
  can_edit: boolean;
  is_set_up: boolean;
  /** Whose history to ask for. Empty before the first change. */
  id: string | null;
  /** How our documents look, for the sample */
  style: TInvoiceStyle;
};

export type TBillingSettingsPayload = Partial<
  Pick<
    TBillingSettings,
    | "legal_name"
    | "address"
    | "tax_number"
    | "company_number"
    | "payment_days"
    | "answered_tax"
    | "language"
    | "names_people"
    | "note"
    | "email_text"
    | "bank"
  >
>;

export type TTaxRate = {
  id: string;
  name: string;
  /** Such as "21" or "7.5" */
  percent: string;
  /** Goes on the invoice, such as why there's no tax */
  note: string;
  is_default: boolean;
  is_archived: boolean;
  /** An invoice went out with it, so the percentage stays */
  is_used: boolean;
};

export type TTaxRatePayload = Partial<Omit<TTaxRate, "id" | "is_used">>;

export type TInvoiceRecipient = { contact_id: string; name: string; email: string };

export type TClientBilling = {
  legal_name: string;
  tax_number: string;
  company_number: string;
  /** Empty: ours */
  payment_days: number | null;
  /** One invoice per budget, or everything on one */
  bills_per_budget: boolean;
  /** Empty: ours */
  language: string;
  address: TBillingAddress;
  /** Empty: the default rate */
  tax_rate_id: string | null;
  recipients: TInvoiceRecipient[];
  missing: ("address" | "recipient" | "tax_number")[];
  can_edit: boolean;
  /** What they paid too much, waiting for a next invoice. Only for people who see all money. */
  credit?: { currency: string; amount: string }[];
};

export type TClientBillingPayload = Partial<
  Pick<
    TClientBilling,
    | "legal_name"
    | "tax_number"
    | "company_number"
    | "payment_days"
    | "bills_per_budget"
    | "language"
    | "address"
    | "tax_rate_id"
  >
>;
