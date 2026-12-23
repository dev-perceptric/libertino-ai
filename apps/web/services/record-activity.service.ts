/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TRecordActivityPage } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class RecordActivityService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(
    workspaceSlug: string,
    recordType: string,
    recordId: string,
    limit: number,
    offset: number
  ): Promise<TRecordActivityPage> {
    return this.get(`/api/workspaces/${workspaceSlug}/activity/${recordType}/${recordId}/`, {
      params: { limit, offset },
    })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
