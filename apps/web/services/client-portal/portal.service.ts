/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TClientFile,
  TFileSignedURLResponse,
  TPageShareComment,
  TPageShareComments,
  TPortal,
  TPortalBudget,
  TPortalBudgets,
  TPortalBudgetTime,
  TPortalComment,
  TPortalDocumentDetail,
  TPortalDocuments,
  TPortalFileRow,
  TPortalInvitation,
  TPortalItem,
  TPortalItemDetail,
  TPortalMilestones,
  TPortalRequestPayload,
  TPortalUpdate,
  TReviewDecision,
} from "@plane/types";
// services
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";

/** What a client can do in one portal. `preview` is the company a team member looks at the portal as. */
export class PortalService extends APIService {
  private fileUploadService: FileUploadService;

  constructor() {
    super(API_BASE_URL);
    this.fileUploadService = new FileUploadService();
  }

  private params(preview?: string) {
    return preview ? { params: { preview } } : {};
  }

  async invitation(slug: string, token: string): Promise<TPortalInvitation> {
    return this.get(`/api/portal/${slug}/join/`, { params: { token } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async join(slug: string, token: string): Promise<{ slug: string }> {
    return this.post(`/api/portal/${slug}/join/`, { token })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async portal(slug: string, preview?: string): Promise<TPortal> {
    return this.get(`/api/portal/${slug}/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** The latest update of each project. */
  async updates(slug: string, preview?: string): Promise<TPortalUpdate[]> {
    return this.get(`/api/portal/${slug}/updates/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Per project, by date. */
  async milestones(slug: string, preview?: string): Promise<TPortalMilestones[]> {
    return this.get(`/api/portal/${slug}/milestones/`, this.params(preview))
      .then((response) => response?.data?.projects)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Pages the team shares, the newest change first. */
  async documents(slug: string, offset: number, limit: number, preview?: string): Promise<TPortalDocuments> {
    return this.get(`/api/portal/${slug}/documents/`, { params: { offset, limit, preview } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** The error keeps its status: 404 means that it isn't shared anymore. */
  async document(slug: string, documentId: string, preview?: string): Promise<TPortalDocumentDetail> {
    return this.get(`/api/portal/${slug}/documents/${documentId}/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw { ...error?.response?.data, status: error?.response?.status };
      });
  }

  /** Budgets the team shares, the ones that are going on first. The error is never empty, also without a connection. */
  async budgets(slug: string, offset: number, limit: number, preview?: string): Promise<TPortalBudgets> {
    return this.get(`/api/portal/${slug}/budgets/`, { params: { offset, limit, preview } })
      .then((response) => response?.data)
      .catch((error) => {
        throw { ...error?.response?.data, status: error?.response?.status };
      });
  }

  /** The error keeps its status: 404 means that it isn't shared anymore, or that the month is gone. */
  async budget(slug: string, budgetId: string, period?: string, preview?: string): Promise<TPortalBudget> {
    return this.get(`/api/portal/${slug}/budgets/${budgetId}/`, { params: { period, preview } })
      .then((response) => response?.data)
      .catch((error) => {
        throw { ...error?.response?.data, status: error?.response?.status };
      });
  }

  /** Opens the file itself */
  receiptPath(slug: string, budgetId: string, expenseId: string): string {
    return `/api/portal/${slug}/budgets/${budgetId}/receipts/${expenseId}/`;
  }

  /** What the hours went to, the newest first. */
  async budgetTime(
    slug: string,
    budgetId: string,
    params: { offset: number; limit: number; period?: string; preview?: string }
  ): Promise<TPortalBudgetTime> {
    return this.get(`/api/portal/${slug}/budgets/${budgetId}/time/`, { params })
      .then((response) => response?.data)
      .catch((error) => {
        throw { ...error?.response?.data, status: error?.response?.status };
      });
  }

  /** Oldest first. */
  async documentComments(
    slug: string,
    documentId: string,
    offset: number,
    limit: number,
    preview?: string
  ): Promise<TPageShareComments> {
    return this.get(`/api/portal/${slug}/documents/${documentId}/comments/`, { params: { offset, limit, preview } })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async commentOnDocument(slug: string, documentId: string, text: string): Promise<TPageShareComment> {
    return this.post(`/api/portal/${slug}/documents/${documentId}/comments/`, { text })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async items(slug: string, preview?: string): Promise<TPortalItem[]> {
    return this.get(`/api/portal/${slug}/items/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async item(slug: string, itemId: string, preview?: string): Promise<TPortalItemDetail> {
    return this.get(`/api/portal/${slug}/items/${itemId}/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async createRequest(slug: string, data: TPortalRequestPayload): Promise<TPortalItemDetail> {
    return this.post(`/api/portal/${slug}/items/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async updateRequest(
    slug: string,
    itemId: string,
    data: Pick<TPortalRequestPayload, "name" | "answers">
  ): Promise<TPortalItemDetail> {
    return this.patch(`/api/portal/${slug}/items/${itemId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async comment(slug: string, itemId: string, text: string): Promise<TPortalComment> {
    return this.post(`/api/portal/${slug}/items/${itemId}/comments/`, { text })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async answerReview(
    slug: string,
    itemId: string,
    roundId: string,
    data: { decision: TReviewDecision; comment: string }
  ): Promise<TPortalItemDetail> {
    return this.post(`/api/portal/${slug}/items/${itemId}/reviews/${roundId}/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  async files(slug: string, preview?: string): Promise<TPortalFileRow[]> {
    return this.get(`/api/portal/${slug}/files/`, this.params(preview))
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** Upload a file, to a work item when `itemId` is set, else to a request that is still being written. */
  async uploadFile(slug: string, file: File, itemId?: string): Promise<TClientFile> {
    const metaData = await getFileMetaDataForUpload(file);
    const signedURL: TFileSignedURLResponse = await this.post(`/api/portal/${slug}/files/`, {
      ...metaData,
      item_id: itemId,
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
    await this.fileUploadService.uploadFile(signedURL.upload_data.url, generateFileUploadPayload(signedURL, file));
    return this.patch(`/api/portal/${slug}/files/${signedURL.asset_id}/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }
}
