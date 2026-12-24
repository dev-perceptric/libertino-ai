/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TPortalReport, TPortalReportRow } from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";

/** Reports the team published, as this reader may see them. */
export class PortalReportService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  reports(
    slug: string,
    params: { offset: number; limit: number; preview?: string }
  ): Promise<{ results: TPortalReportRow[]; total: number }> {
    return readApi(this.get(`/api/portal/${slug}/reports/`, { params }));
  }

  report(slug: string, reportId: string, preview?: string): Promise<TPortalReport> {
    return readApi(this.get(`/api/portal/${slug}/reports/${reportId}/`, { params: { preview } }));
  }

  pdf(slug: string, reportId: string, preview?: string): Promise<Blob> {
    return readApi(
      this.get(`/api/portal/${slug}/reports/${reportId}/pdf/`, { params: { preview }, responseType: "blob" })
    );
  }
}
