/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TNumberSeries, TNumberSeriesKey, TNumberSeriesValues } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class NumberSeriesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  /** `year` is the reader's own, which can differ from the server's on New Year's Eve. */
  async list(workspaceSlug: string, year: number): Promise<TNumberSeries[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/number-series/`, { params: { year } })
      .then((response) => response?.data?.series)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async update(
    workspaceSlug: string,
    year: number,
    series: TNumberSeriesKey,
    data: Partial<TNumberSeriesValues>
  ): Promise<TNumberSeries[]> {
    return this.patch(`/api/workspaces/${workspaceSlug}/number-series/?year=${year}`, { series, ...data })
      .then((response) => response?.data?.series)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
