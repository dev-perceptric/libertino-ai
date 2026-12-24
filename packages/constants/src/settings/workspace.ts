/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TWorkspaceSettingsItem, TWorkspaceSettingsTabs } from "@plane/types";
import { EUserWorkspaceRoles } from "@plane/types";

export enum WORKSPACE_SETTINGS_CATEGORY {
  WORKSPACE = "workspace",
  MONEY = "money",
  TEAM = "team",
  SETUP = "setup",
  CONNECTIONS = "connections",
}

export const WORKSPACE_SETTINGS_CATEGORIES: WORKSPACE_SETTINGS_CATEGORY[] = [
  WORKSPACE_SETTINGS_CATEGORY.WORKSPACE,
  WORKSPACE_SETTINGS_CATEGORY.MONEY,
  WORKSPACE_SETTINGS_CATEGORY.TEAM,
  WORKSPACE_SETTINGS_CATEGORY.SETUP,
  WORKSPACE_SETTINGS_CATEGORY.CONNECTIONS,
];

export const WORKSPACE_SETTINGS_CATEGORY_LABELS: Record<WORKSPACE_SETTINGS_CATEGORY, string> = {
  [WORKSPACE_SETTINGS_CATEGORY.WORKSPACE]: "module_switches.groups.workspace",
  [WORKSPACE_SETTINGS_CATEGORY.MONEY]: "module_switches.groups.money",
  [WORKSPACE_SETTINGS_CATEGORY.TEAM]: "module_switches.groups.team",
  [WORKSPACE_SETTINGS_CATEGORY.SETUP]: "module_switches.groups.setup",
  [WORKSPACE_SETTINGS_CATEGORY.CONNECTIONS]: "module_switches.groups.connections",
};

export const WORKSPACE_SETTINGS: Record<TWorkspaceSettingsTabs, TWorkspaceSettingsItem> = {
  general: {
    key: "general",
    i18n_label: "workspace_settings.settings.general.title",
    href: `/settings`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/`,
  },
  members: {
    key: "members",
    i18n_label: "workspace_settings.settings.members.title",
    href: `/settings/members`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/members/`,
  },
  export: {
    key: "export",
    i18n_label: "workspace_settings.settings.exports.title",
    href: `/settings/exports`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/exports/`,
  },
  "client-portal": {
    key: "client-portal",
    i18n_label: "client_portal.settings.title",
    href: `/settings/client-portal`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "clients",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/client-portal/`,
  },
  prices: {
    key: "prices",
    i18n_label: "budgets.prices.title",
    href: `/settings/prices`,
    // Members need access to every amount as well
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    module: "budgets",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/prices/`,
  },
  sales: {
    key: "sales",
    i18n_label: "deals.settings.title",
    href: `/settings/sales`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "sales",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/sales/`,
  },
  "project-templates": {
    key: "project-templates",
    i18n_label: "project_templates.title",
    href: `/settings/project-templates`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/project-templates/`,
  },
  ai: {
    key: "ai",
    i18n_label: "ai_assistant.settings.title",
    href: `/settings/ai`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "ai",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/ai/`,
  },
  webhooks: {
    key: "webhooks",
    i18n_label: "workspace_settings.settings.webhooks.title",
    href: `/settings/webhooks`,
    access: [EUserWorkspaceRoles.ADMIN],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/webhooks/`,
  },
  modules: {
    key: "modules",
    i18n_label: "module_switches.title",
    href: `/settings/modules`,
    access: [EUserWorkspaceRoles.ADMIN],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/modules/`,
  },
  numbers: {
    key: "numbers",
    i18n_label: "number_series.title",
    href: `/settings/numbers`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "budgets",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/numbers/`,
  },
  "working-hours": {
    key: "working-hours",
    i18n_label: "working_hours.title",
    href: `/settings/working-hours`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/working-hours/`,
  },
  holidays: {
    key: "holidays",
    i18n_label: "working_hours.holidays.title",
    href: `/settings/holidays`,
    access: [EUserWorkspaceRoles.ADMIN],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/holidays/`,
  },
  time: {
    key: "time",
    i18n_label: "time.title",
    href: `/settings/time`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "time",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/time/`,
  },
  approvals: {
    key: "approvals",
    i18n_label: "approvals.title",
    href: `/settings/approvals`,
    access: [EUserWorkspaceRoles.ADMIN],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/approvals/`,
  },
  documents: {
    key: "documents",
    i18n_label: "documents.settings.title",
    href: `/settings/documents`,
    access: [EUserWorkspaceRoles.ADMIN],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/documents/`,
  },
  billing: {
    key: "billing",
    i18n_label: "billing_settings.title",
    href: `/settings/billing`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "billing",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/billing/`,
  },
  "online-payments": {
    key: "online-payments",
    i18n_label: "payments.account.title",
    href: `/settings/online-payments`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "billing",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/online-payments/`,
  },
  reminders: {
    key: "reminders",
    i18n_label: "invoice_reminders.title",
    href: `/settings/reminders`,
    // Members need access to every amount as well
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    module: "billing",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/reminders/`,
  },
  automations: {
    key: "automations",
    i18n_label: "automation_rules.title",
    href: `/settings/automations`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    module: "automations",
    highlight: (pathname: string, baseUrl: string) => pathname.startsWith(`${baseUrl}/settings/automations/`),
  },
  "time-off": {
    key: "time-off",
    i18n_label: "time_off.title",
    href: `/settings/time-off`,
    access: [EUserWorkspaceRoles.ADMIN],
    module: "time_off",
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/time-off/`,
  },
  "deleted-items": {
    key: "deleted-items",
    i18n_label: "deleted_items.title",
    href: `/settings/deleted-items`,
    access: [EUserWorkspaceRoles.ADMIN, EUserWorkspaceRoles.MEMBER],
    highlight: (pathname: string, baseUrl: string) => pathname === `${baseUrl}/settings/deleted-items/`,
  },
};

export const WORKSPACE_SETTINGS_ACCESS = Object.fromEntries(
  Object.entries(WORKSPACE_SETTINGS).map(([_, { href, access }]) => [href, access])
);

export const GROUPED_WORKSPACE_SETTINGS: Record<WORKSPACE_SETTINGS_CATEGORY, TWorkspaceSettingsItem[]> = {
  [WORKSPACE_SETTINGS_CATEGORY.WORKSPACE]: [
    WORKSPACE_SETTINGS["general"],
    WORKSPACE_SETTINGS["members"],
    WORKSPACE_SETTINGS["modules"],
    WORKSPACE_SETTINGS["client-portal"],
    WORKSPACE_SETTINGS["deleted-items"],
  ],
  [WORKSPACE_SETTINGS_CATEGORY.MONEY]: [
    WORKSPACE_SETTINGS["prices"],
    WORKSPACE_SETTINGS["sales"],
    WORKSPACE_SETTINGS["numbers"],
    WORKSPACE_SETTINGS["documents"],
    WORKSPACE_SETTINGS["billing"],
    WORKSPACE_SETTINGS["online-payments"],
    WORKSPACE_SETTINGS["reminders"],
  ],
  [WORKSPACE_SETTINGS_CATEGORY.TEAM]: [
    WORKSPACE_SETTINGS["working-hours"],
    WORKSPACE_SETTINGS["holidays"],
    WORKSPACE_SETTINGS["time"],
    WORKSPACE_SETTINGS["approvals"],
    WORKSPACE_SETTINGS["time-off"],
  ],
  [WORKSPACE_SETTINGS_CATEGORY.SETUP]: [
    WORKSPACE_SETTINGS["project-templates"],
    WORKSPACE_SETTINGS["automations"],
    WORKSPACE_SETTINGS["ai"],
  ],
  [WORKSPACE_SETTINGS_CATEGORY.CONNECTIONS]: [WORKSPACE_SETTINGS["webhooks"], WORKSPACE_SETTINGS["export"]],
};
