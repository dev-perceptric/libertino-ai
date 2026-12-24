/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TDeletedItem, TDeletedKind, TRestoredItem } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** What was deleted a short while ago, and bringing it back. */
export class DeletedItemsService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  list(
    workspaceSlug: string,
    params: { type?: TDeletedKind; limit: number; offset: number }
  ): Promise<{ results: TDeletedItem[]; total: number }> {
    return readApi(this.get(`/api/workspaces/${workspaceSlug}/deleted/`, { params }));
  }

  restore(workspaceSlug: string, itemId: string): Promise<TRestoredItem> {
    return readApi(this.post(`/api/workspaces/${workspaceSlug}/deleted/${itemId}/restore/`));
  }
}
