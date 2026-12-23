/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The parts of the app a workspace can use, in the order of the menu. */
export type TModuleKey =
  | "projects"
  | "clients"
  | "time"
  | "budgets"
  | "billing"
  | "sales"
  | "planning"
  | "time_off"
  | "reports"
  | "automations"
  | "ai";

export type TModule = {
  key: TModuleKey;
  is_on: boolean;
  can_switch: boolean;
  /** Turned on together with this one. */
  needs: TModuleKey | null;
  /** Turned off together with this one. */
  needed_by: TModuleKey[];
};

export type TModuleSwitches = {
  modules: TModule[];
  /** Everything that switched with the last change. */
  changed: TModuleKey[];
};
