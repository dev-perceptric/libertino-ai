/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TModuleKey } from "./module-switches";

export type TNotificationSwitch = {
  /** "workspace" holds what belongs to no module, such as working hours. */
  module: TModuleKey | "workspace";
  in_app: boolean;
  email: boolean;
};
