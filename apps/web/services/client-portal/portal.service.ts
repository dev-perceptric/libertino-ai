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
  TPortal,
  TPortalComment,
  TPortalFileRow,
  TPortalInvitation,
  TPortalItem,
  TPortalItemDetail,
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
