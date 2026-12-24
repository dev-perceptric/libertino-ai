/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TCreditInvoice,
  TFileSignedURLResponse,
  TInvoice,
  TInvoiceChoices,
  TInvoiceGroup,
  TInvoiceLinePayload,
  TInvoicePayload,
  TInvoicePick,
  TInvoiceRow,
  TNewInvoice,
  TReadyDrafts,
  TReadyToInvoice,
  TSendInvoice,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";

export type TInvoiceFilters = {
  /** One or more, with commas. Also `open` and `overdue` */
  state?: string;
  client?: string;
  budget?: string;
  search?: string;
  /** YYYY-MM-DD */
  from?: string;
  to?: string;
  /** How long it's late */
  age?: string;
};

/**
 * Invoices, from a draft to what was sent. A change answers with the whole invoice, and throws a `TInvoiceProblem`
 * when it wasn't saved. `today` is the reader's own day, which the server counts with.
 */
export class InvoiceService extends APIService {
  private fileUploadService: FileUploadService;

  constructor() {
    super(API_BASE_URL);
    this.fileUploadService = new FileUploadService();
  }

  /** The address of an invoice, or of something on it. */
  private url(workspaceSlug: string, invoiceId: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/invoices/${invoiceId}/${path}`;
  }

  invoices(
    workspaceSlug: string,
    params: TInvoiceFilters & { offset: number; limit: number; today: string }
  ): Promise<{ results: TInvoiceRow[]; total: number }> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/invoices/`, { params }));
  }

  invoice(workspaceSlug: string, invoiceId: string, today: string): Promise<TInvoice> {
    return readApi(this.get(this.url(workspaceSlug, invoiceId), { params: { today } }));
  }

  /** What can be billed for a client or a budget. */
  choices(
    workspaceSlug: string,
    params: { client?: string; budget?: string; until?: string; today: string }
  ): Promise<TInvoiceChoices> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/invoices/choices/`, { params }));
  }

  create(workspaceSlug: string, data: TNewInvoice, today: string): Promise<TInvoice> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/invoices/`, data, { params: { today } }));
  }

  update(
    workspaceSlug: string,
    invoiceId: string,
    data: TInvoicePayload & { version: number },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.patch(this.url(workspaceSlug, invoiceId), data, { params: { today } }));
  }

  remove(workspaceSlug: string, invoiceId: string): Promise<void> {
    return readApi(this.delete(this.url(workspaceSlug, invoiceId)));
  }

  /** Type a line, or bill something of a budget. */
  addLine(
    workspaceSlug: string,
    invoiceId: string,
    data: (TInvoiceLinePayload | TInvoicePick) & { version: number; is_confirmed?: boolean },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "lines/"), data, { params: { today } }));
  }

  updateLine(
    workspaceSlug: string,
    invoiceId: string,
    lineId: string,
    data: TInvoiceLinePayload & { version: number },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.patch(this.url(workspaceSlug, invoiceId, `lines/${lineId}/`), data, { params: { today } }));
  }

  removeLine(
    workspaceSlug: string,
    invoiceId: string,
    lineId: string,
    version: number,
    today: string
  ): Promise<TInvoice> {
    return readApi(
      this.delete(this.url(workspaceSlug, invoiceId, `lines/${lineId}/`), { version }, { params: { today } })
    );
  }

  saveOrder(
    workspaceSlug: string,
    invoiceId: string,
    data: { line_ids: string[]; version: number },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "order/"), data, { params: { today } }));
  }

  /** Put the hours of a budget together in another way. */
  group(
    workspaceSlug: string,
    invoiceId: string,
    data: { budget_id: string; by: TInvoiceGroup; version: number },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "group/"), data, { params: { today } }));
  }

  /** Bill the hours past the ceiling of a budget line too. */
  billOver(
    workspaceSlug: string,
    invoiceId: string,
    data: { service_id: string; version: number },
    today: string
  ): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "over/"), data, { params: { today } }));
  }

  /** The hours that changed are fine. */
  markSeen(workspaceSlug: string, invoiceId: string, version: number, today: string): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "seen/"), { version }, { params: { today } }));
  }

  async addFile(workspaceSlug: string, invoiceId: string, file: File): Promise<TInvoice> {
    const metaData = await getFileMetaDataForUpload(file);
    const signedURL = await readApi<TFileSignedURLResponse>(
      this.post(this.url(workspaceSlug, invoiceId, "files/"), metaData)
    );
    await this.fileUploadService.uploadFile(signedURL.upload_data.url, generateFileUploadPayload(signedURL, file));
    return readApi(this.patch(this.url(workspaceSlug, invoiceId, `files/${signedURL.asset_id}/`)));
  }

  removeFile(workspaceSlug: string, invoiceId: string, assetId: string): Promise<TInvoice> {
    return readApi(this.delete(this.url(workspaceSlug, invoiceId, `files/${assetId}/`)));
  }

  /** The stored file, or of a draft how it looks now. */
  pdf(workspaceSlug: string, invoiceId: string): Promise<Blob> {
    return readApi(this.get(this.url(workspaceSlug, invoiceId, "pdf/"), { responseType: "blob" }));
  }

  ready(workspaceSlug: string, until: string, today: string): Promise<TReadyToInvoice> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/invoices/ready/`, { params: { until, today } }));
  }

  /** A draft for each client. One that doesn't work doesn't stop the others. */
  createDrafts(
    workspaceSlug: string,
    data: { until: string; clients: { client_id: string; currency: string; budget_ids: string[] }[] },
    today: string
  ): Promise<TReadyDrafts> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/invoices/drafts/`, data, { params: { today } }));
  }

  send(workspaceSlug: string, invoiceId: string, data: TSendInvoice, today: string): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "send/"), data, { params: { today } }));
  }

  /** Don't let it go out by itself. It's a draft again. */
  unschedule(workspaceSlug: string, invoiceId: string): Promise<TInvoice> {
    return readApi(this.delete(this.url(workspaceSlug, invoiceId, "send/")));
  }

  /** Try addresses that failed again, or send it to someone else. */
  sendEmails(
    workspaceSlug: string,
    invoiceId: string,
    data: { ids: string[] } | { emails: string[] }
  ): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "emails/"), data));
  }

  /** A new link to open it with. The old one stops right away. */
  newLink(workspaceSlug: string, invoiceId: string): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "link/")));
  }

  /** Answers with a draft credit note. */
  credit(workspaceSlug: string, invoiceId: string, data: TCreditInvoice): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "credit/"), data));
  }

  /** Answers with a new draft, which goes out together with a credit note for all of the old one. */
  fix(workspaceSlug: string, invoiceId: string): Promise<TInvoice> {
    return readApi(this.post(this.url(workspaceSlug, invoiceId, "fix/")));
  }
}
