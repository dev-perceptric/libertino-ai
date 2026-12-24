/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TPortalProposalRow, TProposalPage, TProposalReplyPayload } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** Where a client reads a proposal: signed in to the portal, or with the link from the email. */
export type TProposalSource =
  | { slug: string; proposalId: string; preview?: string; token?: undefined }
  | { slug: string; token: string };

/** Proposals as the client sees them. The token of a link goes in a header, so no address has it. */
export class PortalProposalService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private at(source: TProposalSource, path = ""): string {
    return source.token === undefined
      ? `/api/portal/${source.slug}/proposals/${source.proposalId}/${path}`
      : `/api/portal/${source.slug}/proposal-link/${path}`;
  }

  private config(source: TProposalSource) {
    return source.token === undefined
      ? { params: { preview: source.preview } }
      : { headers: { "X-Proposal-Link": source.token } };
  }

  proposals(
    slug: string,
    params: { offset: number; limit: number; state?: "sent" | "accepted"; preview?: string }
  ): Promise<{ results: TPortalProposalRow[]; total: number }> {
    return readApi(this.get(`/api/portal/${slug}/proposals/`, { params }));
  }

  page(source: TProposalSource): Promise<TProposalPage> {
    return readApi(this.get(this.at(source), this.config(source)));
  }

  /** So the team knows that it was read. */
  markOpened(source: TProposalSource): Promise<void> {
    return readApi(this.post(this.at(source, "opened/"), {}, this.config(source)));
  }

  /** Emails a code to someone it was sent to. Only by link: in the portal we know who it is. */
  sendCode(source: TProposalSource, email: string): Promise<void> {
    return readApi(this.post(this.at(source, "code/"), { email }, this.config(source)));
  }

  answer(source: TProposalSource, data: TProposalReplyPayload): Promise<TProposalPage> {
    return readApi(this.post(this.at(source, "answer/"), data, this.config(source)));
  }

  /** After the last day: they'd like another one. */
  askAgain(source: TProposalSource): Promise<void> {
    return readApi(this.post(this.at(source, "ask-again/"), {}, this.config(source)));
  }

  /** As it was sent. The signed copy only opens in the portal. */
  pdf(source: TProposalSource, isSigned = false): Promise<Blob> {
    const { params, ...config } = { params: {}, ...this.config(source) };
    return readApi(
      this.get(this.at(source, "pdf/"), {
        ...config,
        params: { ...params, ...(isSigned ? { copy: "signed" } : {}) },
        responseType: "blob",
      })
    );
  }
}
