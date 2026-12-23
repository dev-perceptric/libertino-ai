/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Which parts of the app this workspace uses. For now it's all of them. */
export const useModules = (_workspaceSlug: string): { isOn: (key: string) => boolean; isLoaded: boolean } => ({
  isOn: () => true,
  isLoaded: true,
});
