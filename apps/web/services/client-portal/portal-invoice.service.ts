/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TPortalInvoice, TPortalInvoiceRow } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** Where a client reads an invoice: signed in to the portal, or with the link from the email. */
export type TInvoiceSource =
  | { slug: string; invoiceId: string; preview?: string; token?: undefined }
  | { slug: string; token: string };

/** Invoices as the client sees them. The token of a link goes in a header, so no address has it. */
export class PortalInvoiceService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private at(source: TInvoiceSource, path = ""): string {
    return source.token === undefined
      ? `/api/portal/${source.slug}/invoices/${source.invoiceId}/${path}`
      : `/api/portal/${source.slug}/invoice-link/${path}`;
  }

  private config(source: TInvoiceSource) {
    return source.token === undefined
      ? { params: { preview: source.preview } }
      : { headers: { "X-Invoice-Link": source.token } };
  }

  invoices(
    slug: string,
    params: { offset: number; limit: number; due?: 1; preview?: string }
  ): Promise<{ results: TPortalInvoiceRow[]; total: number }> {
    return readApi(this.get(`/api/portal/${slug}/invoices/`, { params }));
  }

  invoice(source: TInvoiceSource): Promise<TPortalInvoice> {
    return readApi(this.get(this.at(source), this.config(source)));
  }

  pdf(source: TInvoiceSource): Promise<Blob> {
    return readApi(this.get(this.at(source, "pdf/"), { ...this.config(source), responseType: "blob" }));
  }

  /** An address that works for a minute. */
  file(source: TInvoiceSource, assetId: string): Promise<{ url: string }> {
    return readApi(this.get(this.at(source, `files/${assetId}/`), this.config(source)));
  }

  /** So the team knows that it was seen. */
  markOpened(source: TInvoiceSource): Promise<void> {
    return readApi(this.post(this.at(source, "opened/"), {}, this.config(source)));
  }

  ask(source: TInvoiceSource, data: { text: string; name?: string; email?: string }): Promise<void> {
    return readApi(this.post(this.at(source, "questions/"), data, this.config(source)));
  }
}
