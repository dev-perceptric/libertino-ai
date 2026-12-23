/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isAxiosError } from "axios";
// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TDocumentLook, TDocumentStyle } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

/** The answer to a request for a file is a file too, also when it's an error. */
const readFileError = async (error: unknown): Promise<unknown> => {
  const data: unknown = isAxiosError(error) ? error.response?.data : undefined;
  if (!(data instanceof Blob)) return data;
  try {
    return JSON.parse(await data.text());
  } catch {
    // Not from our server, such as a page of a proxy in between
    return undefined;
  }
};

export class DocumentService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async style(workspaceSlug: string): Promise<TDocumentStyle> {
    return this.get(`/api/workspaces/${workspaceSlug}/document-style/`)
      .then((response) => response?.data)
      .catch((error) => {
        // Without an answer there's no data, and the page would go on waiting
        throw error?.response?.data || error;
      });
  }

  async updateStyle(workspaceSlug: string, data: TDocumentLook): Promise<TDocumentStyle> {
    return this.patch(`/api/workspaces/${workspaceSlug}/document-style/`, data)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data;
      });
  }

  /** A sample document as a PDF, with a look that isn't saved yet. */
  async preview(workspaceSlug: string, data: TDocumentLook & { language: string }, signal: AbortSignal): Promise<Blob> {
    try {
      const response = await this.post(`/api/workspaces/${workspaceSlug}/document-style/preview/`, data, {
        responseType: "blob",
        signal,
      });
      return response.data;
    } catch (error) {
      throw await readFileError(error);
    }
  }
}
