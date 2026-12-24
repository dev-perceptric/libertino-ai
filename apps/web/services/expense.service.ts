/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { AxiosRequestConfig } from "axios";
// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TExpense,
  TExpenseFilters,
  TExpensePayload,
  TExpenses,
  TFileSignedURLResponse,
  TPlacedExpenses,
  TPlaceExpensesPayload,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";
import { readAnswer } from "@/services/read-answer";

/** What people buy for a client or for themselves, with a receipt each. */
export class ExpenseService extends APIService {
  private fileUploadService = new FileUploadService();

  constructor() {
    super(API_BASE_URL);
  }

  private url(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/expenses/${path}`;
  }

  list(workspaceSlug: string, params: TExpenseFilters & { limit: number; offset: number }): Promise<TExpenses> {
    return readAnswer(this.get(this.url(workspaceSlug), { params }));
  }

  expense(workspaceSlug: string, expenseId: string): Promise<TExpense> {
    return readAnswer(this.get(this.url(workspaceSlug, `${expenseId}/`)));
  }

  create(workspaceSlug: string, data: TExpensePayload): Promise<TExpense> {
    return readAnswer(this.post(this.url(workspaceSlug), data));
  }

  update(workspaceSlug: string, expenseId: string, data: Partial<TExpensePayload>): Promise<TExpense> {
    return readAnswer(this.patch(this.url(workspaceSlug, `${expenseId}/`), data));
  }

  remove(workspaceSlug: string, expenseId: string): Promise<void> {
    return readAnswer(this.delete(this.url(workspaceSlug, `${expenseId}/`)));
  }

  /** Puts many on a budget. One that can't go doesn't hold up the others. */
  place(workspaceSlug: string, data: TPlaceExpensesPayload): Promise<TPlacedExpenses> {
    return readAnswer(this.post(this.url(workspaceSlug, "place/"), data));
  }

  /** Opens the file. The link in the answer stops working after a few minutes, so ask for it each time. */
  receiptUrl(workspaceSlug: string, expenseId: string): string {
    return `${API_BASE_URL}${this.url(workspaceSlug, `${expenseId}/receipt/`)}`;
  }

  /** Takes the place of the receipt before it. */
  async uploadReceipt(
    workspaceSlug: string,
    expenseId: string,
    file: File,
    onProgress: AxiosRequestConfig["onUploadProgress"]
  ): Promise<TExpense> {
    const url = this.url(workspaceSlug, `${expenseId}/receipt/`);
    const signed = await readAnswer<TFileSignedURLResponse>(this.post(url, await getFileMetaDataForUpload(file)));
    await this.fileUploadService.uploadFile(
      signed.upload_data.url,
      generateFileUploadPayload(signed, file),
      onProgress
    );
    return readAnswer(this.patch(url, { asset_id: signed.asset_id }));
  }

  removeReceipt(workspaceSlug: string, expenseId: string): Promise<TExpense> {
    return readAnswer(this.delete(this.url(workspaceSlug, `${expenseId}/receipt/`)));
  }
}
