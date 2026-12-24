/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TBankLine,
  TBankMatches,
  TBankPayment,
  TBankRecorded,
  TInvoicePayments,
  TPaymentAccount,
  TPaymentPayload,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** What came in on invoices, and the Stripe account it comes in on. Each change answers with how it is now. */
export class PaymentsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** The address of the payments on an invoice, or of one of them. */
  private url(workspaceSlug: string, invoiceId: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/payments/${path}`;
  }

  payments(workspaceSlug: string, invoiceId: string, today: string): Promise<TInvoicePayments> {
    return readApi(this.get(this.url(workspaceSlug, invoiceId), { params: { today } }));
  }

  record(workspaceSlug: string, invoiceId: string, data: TPaymentPayload, today: string): Promise<TInvoicePayments> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId), data, { params: { today } }));
  }

  /** Only what someone typed. What came through Stripe changes there. */
  update(
    workspaceSlug: string,
    invoiceId: string,
    paymentId: string,
    data: TPaymentPayload,
    today: string
  ): Promise<TInvoicePayments> {
    return readApi(this.patch(this.url(workspaceSlug, invoiceId, `${paymentId}/`), data, { params: { today } }));
  }

  remove(workspaceSlug: string, invoiceId: string, paymentId: string, today: string): Promise<TInvoicePayments> {
    return readApi(this.delete(this.url(workspaceSlug, invoiceId, `${paymentId}/`), {}, { params: { today } }));
  }

  /** What a refund was for. */
  answer(
    workspaceSlug: string,
    invoiceId: string,
    paymentId: string,
    answer: "credit" | "to_pay",
    today: string
  ): Promise<TInvoicePayments> {
    return readApi(
      this.post(this.url(workspaceSlug, invoiceId, `${paymentId}/answer/`), { answer }, { params: { today } })
    );
  }

  /** Pay with what the client has with us. */
  payWithCredit(workspaceSlug: string, invoiceId: string, amount: string, today: string): Promise<TInvoicePayments> {
    return readApi(
      this.post(
        `/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/use-credit/`,
        { amount },
        { params: { today } }
      )
    );
  }

  /** The invoices that lines of a bank statement are probably for. */
  match(workspaceSlug: string, data: { currency: string; lines: TBankLine[] }): Promise<TBankMatches> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/payments/match/`, data));
  }

  /** One that doesn't work doesn't stop the others. */
  recordMany(workspaceSlug: string, payments: TBankPayment[], today: string): Promise<TBankRecorded> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/payments/bulk/`, { payments }, { params: { today } }));
  }

  account(workspaceSlug: string): Promise<TPaymentAccount> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/payment-account/`));
  }

  /** A page at Stripe to start or go on. Empty when there's nothing to fill in. */
  connect(workspaceSlug: string): Promise<{ url: string | null }> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/payment-account/`));
  }

  /** Asks Stripe how it stands now. */
  checkAccount(workspaceSlug: string): Promise<TPaymentAccount> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/payment-account/check/`));
  }

  updateAccount(workspaceSlug: string, data: { allows_part: boolean }): Promise<TPaymentAccount> {
    return readApi(this.patch(`/api/workspaces/${workspaceSlug}/payment-account/`, data));
  }

  disconnect(workspaceSlug: string): Promise<TPaymentAccount> {
    return readApi(this.delete(`/api/workspaces/${workspaceSlug}/payment-account/`));
  }
}
