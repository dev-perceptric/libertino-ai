/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TBookingLines, TBookingLinesParams, TNotPlannedList, TProjectBar } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** `today` is the reader's own day. Hours that are left count from there. */
type TToday = { today: string };

/** Sold hours that nobody is booked for yet. */
export class LeftToPlanService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private at(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/left-to-plan/${path}`;
  }

  notPlanned(
    workspaceSlug: string,
    params: TToday & { client?: string; project?: string; limit: number; offset: number }
  ): Promise<TNotPlannedList> {
    return readApi(this.get(this.at(workspaceSlug), { params }));
  }

  /** The lines a booking can take hours of, with what it would use. */
  lines(workspaceSlug: string, params: TToday & TBookingLinesParams): Promise<TBookingLines> {
    // A list repeats its name: "user=a&user=b"
    return readApi(this.get(this.at(workspaceSlug, "lines/"), { params, paramsSerializer: { indexes: null } }));
  }

  projects(workspaceSlug: string, params: TToday & { ids: string }): Promise<Record<string, TProjectBar>> {
    return readApi(this.get(this.at(workspaceSlug, "projects/"), { params }));
  }
}
