/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TInvoiceExport, TInvoiceTotals } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";
import type { TInvoiceFilters } from "@/services/invoice.service";

/** Who owes what, and the file with it for the bookkeeper. */
export class WhoOwesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** By currency, because dollars and euros don't add up. */
  totals(
    workspaceSlug: string,
    params: Omit<TInvoiceFilters, "state"> & { today: string }
  ): Promise<TInvoiceTotals> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/invoices/totals/`, { params }));
  }

  /** The address of the files for the bookkeeper, or of one of them. */
  private url(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/invoice-exports/${path}`;
  }

  /** Someone works on it from now on. Ask for it again until it's ready. */
  makeExport(workspaceSlug: string, data: { from: string; to: string }): Promise<TInvoiceExport> {
    return readApi(this.post(this.url(workspaceSlug), data));
  }

  export(workspaceSlug: string, exportId: string): Promise<TInvoiceExport> {
    return readApi(this.get(this.url(workspaceSlug, `${exportId}/`)));
  }

  /** The address to open. It sends the browser on to the file. */
  getFileUrl(workspaceSlug: string, exportId: string): string {
    return `${API_BASE_URL}${this.url(workspaceSlug, `${exportId}/file/`)}`;
  }
}
