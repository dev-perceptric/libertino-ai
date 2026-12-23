/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TNotificationSwitch } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class NotificationSwitchesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string): Promise<TNotificationSwitch[]> {
    return this.get(`/api/workspaces/${workspaceSlug}/notification-switches/`)
      .then((response) => response?.data?.switches)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  async set(
    workspaceSlug: string,
    data: Pick<TNotificationSwitch, "module"> & Partial<TNotificationSwitch>
  ): Promise<TNotificationSwitch[]> {
    return this.patch(`/api/workspaces/${workspaceSlug}/notification-switches/`, data)
      .then((response) => response?.data?.switches)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
