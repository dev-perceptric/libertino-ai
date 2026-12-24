/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import { generateFileUploadPayload, getFileMetaDataForUpload } from "@plane/services";
import type {
  TClientProposalRow,
  TDealProposals,
  TFileSignedURLResponse,
  TProposal,
  TProposalPayload,
  TProposalSendPayload,
  TRecordYesPayload,
} from "@plane/types";

// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";
import { FileUploadService } from "@/services/file-upload.service";

/** Proposals for the team. A change answers with the whole proposal, and throws a `TProposalProblem` when it can't. */
export class ProposalService extends APIService {
  private fileUploadService: FileUploadService;

  constructor() {
    super(API_BASE_URL);
    this.fileUploadService = new FileUploadService();
  }

  private url(workspaceSlug: string, proposalId: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/proposals/${proposalId}/${path}`;
  }

  /** All versions, the newest first. */
  ofDeal(workspaceSlug: string, dealId: string): Promise<TDealProposals> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/deals/${dealId}/proposals/`));
  }

  /** The newest version of each deal of a client. */
  ofClient(
    workspaceSlug: string,
    clientId: string,
    params: { offset: number; limit: number }
  ): Promise<{ results: TClientProposalRow[]; total: number }> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/clients/${clientId}/proposals/`, { params }));
  }

  /** The first draft, or the next version with the texts of the last one. */
  create(workspaceSlug: string, dealId: string): Promise<TProposal> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/deals/${dealId}/proposals/`, {}));
  }

  proposal(workspaceSlug: string, proposalId: string): Promise<TProposal> {
    return readApi(this.get(this.url(workspaceSlug, proposalId)));
  }

  update(
    workspaceSlug: string,
    proposalId: string,
    data: Partial<TProposalPayload> & { revision: number }
  ): Promise<TProposal> {
    return readApi(this.patch(this.url(workspaceSlug, proposalId), data));
  }

  remove(workspaceSlug: string, proposalId: string): Promise<void> {
    return readApi(this.delete(this.url(workspaceSlug, proposalId)));
  }

  send(workspaceSlug: string, proposalId: string, data: TProposalSendPayload): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "send/"), data));
  }

  remind(workspaceSlug: string, proposalId: string): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "remind/"), {}));
  }

  /** The first email once more, for when it didn't go out. */
  emailAgain(workspaceSlug: string, proposalId: string, recipient_id: string): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "emails/"), { recipient_id }));
  }

  addRecipient(workspaceSlug: string, proposalId: string, contact_id: string): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "recipients/"), { contact_id }));
  }

  switchLink(workspaceSlug: string, proposalId: string, is_on: boolean): Promise<TProposal> {
    return readApi(this.patch(this.url(workspaceSlug, proposalId, "link/"), { is_on }));
  }

  /** The old ones stop working. */
  renewLink(workspaceSlug: string, proposalId: string): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "link/"), {}));
  }

  /** What they signed on paper. It belongs to the answer once that's recorded. */
  async upload(
    workspaceSlug: string,
    proposalId: string,
    file: File
  ): Promise<{ id: string; name: string; size: number }> {
    const metaData = await getFileMetaDataForUpload(file);
    const signedURL = await readApi<TFileSignedURLResponse>(
      this.post(this.url(workspaceSlug, proposalId, "files/"), metaData)
    );
    await this.fileUploadService.uploadFile(signedURL.upload_data.url, generateFileUploadPayload(signedURL, file));
    return { id: signedURL.asset_id, name: file.name, size: file.size };
  }

  recordYes(workspaceSlug: string, proposalId: string, data: TRecordYesPayload): Promise<TProposal> {
    return readApi(this.post(this.url(workspaceSlug, proposalId, "record-yes/"), data));
  }

  /** As it was sent, or with the page that says who accepted it. */
  pdf(workspaceSlug: string, proposalId: string, isSigned = false): Promise<Blob> {
    return readApi(
      this.get(this.url(workspaceSlug, proposalId, "pdf/"), {
        params: isSigned ? { copy: "signed" } : {},
        responseType: "blob",
      })
    );
  }

  /** Where the file of a recorded yes opens. */
  fileUrl(workspaceSlug: string, proposalId: string, assetId: string): string {
    return `${API_BASE_URL}${this.url(workspaceSlug, proposalId, `files/${assetId}/`)}`;
  }
}
