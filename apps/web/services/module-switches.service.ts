/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type { TModuleKey, TModuleSwitches } from "@plane/types";
// services
import { APIService } from "@/services/api.service";

export class ModuleSwitchesService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  async list(workspaceSlug: string): Promise<TModuleSwitches> {
    return this.get(`/api/workspaces/${workspaceSlug}/module-switches/`)
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }

  /** What a module needs is turned on with it, and what needs it is turned off with it. */
  async set(workspaceSlug: string, key: TModuleKey, is_on: boolean): Promise<TModuleSwitches> {
    return this.patch(`/api/workspaces/${workspaceSlug}/module-switches/`, { key, is_on })
      .then((response) => response?.data)
      .catch((error) => {
        throw error?.response?.data ?? error;
      });
  }
}
