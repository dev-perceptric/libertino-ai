/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export const NAMESPACES = [
  "accessibility",
  "auth",
  "automation",
  "budgets",
  "automation-rules",
  "client-portal",
  "common",
  "cycle",
  "editor",
  "empty-state",
  "home",
  "inbox",
  "integration",
  "module",
  "navigation",
  "notification",
  "page",
  "power-k",
  "project",
  "dashboards",
  "project-overview",
  "project-settings",
  "reports",
  "settings",
  "stickies",
  "template",
  "time-tracking",
  "tour",
  "update",
  "wiki",
  "work-item",
  "work-item-type",
  "workflow",
  "workspace",
  "workspace-settings",
  "approvals",
  "module-switches",
  "number-series",
  "record-activity",
  "working-hours",
  "documents",
  "project-templates",
  "repeating-work",
  "milestones",
  "shared-pages",
  "bulk-changes",
  "project-closing",
  "ai-assistant",
  "retainers",
  "budget-limits",
  "portal-budget",
  "budget-history",
] as const;

export type TNamespace = (typeof NAMESPACES)[number];

export const DEFAULT_NAMESPACE: TNamespace = "common";
