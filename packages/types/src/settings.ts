/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// local imports
import type { EUserProjectRoles } from ".";
import type { TModuleKey } from "./module-switches";
import type { EUserWorkspaceRoles } from "./workspace";

export type TProfileSettingsTabs = "general" | "preferences" | "notifications" | "security" | "api-tokens";

export type TWorkspaceSettingsTabs =
  | "general"
  | "members"
  | "export"
  | "client-portal"
  | "prices"
  | "sales"
  | "webhooks"
  | "modules"
  | "numbers"
  | "working-hours"
  | "holidays"
  | "time"
  | "approvals"
  | "documents"
  | "project-templates"
  | "automations"
  | "ai"
  | "time-off"
  | "billing"
  | "online-payments"
  | "reminders"
  | "deleted-items";
export type TWorkspaceSettingsItem = {
  key: TWorkspaceSettingsTabs;
  i18n_label: string;
  href: string;
  access: EUserWorkspaceRoles[];
  /** Left out of the menu while this module is off. */
  module?: TModuleKey;
  highlight: (pathname: string, baseUrl: string) => boolean;
};

export type TProjectSettingsTabs =
  | "general"
  | "members"
  | "features_cycles"
  | "features_modules"
  | "features_views"
  | "features_pages"
  | "features_intake"
  | "states"
  | "labels"
  | "estimates"
  | "automations"
  | "automation-rules";
export type TProjectSettingsItem = {
  key: TProjectSettingsTabs;
  i18n_label: string;
  href: string;
  access: EUserProjectRoles[];
  /** Left out of the menu while this module is off. */
  module?: TModuleKey;
  highlight: (pathname: string, baseUrl: string) => boolean;
};
