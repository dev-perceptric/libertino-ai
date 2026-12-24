/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import {
  AiStarFourOutline,
  CardOutline,
  ImageOutline,
  LockOutline,
  MailOutline,
  SettingsOutline,
  WorkspaceOutline,
} from "@makeplane/propel/icons";
// types
import type { TSidebarMenuItem } from "./types";

export type TCoreSidebarMenuKey = "general" | "email" | "workspace" | "authentication" | "ai" | "payments" | "image";

export const coreSidebarMenuLinks: Record<TCoreSidebarMenuKey, TSidebarMenuItem> = {
  general: {
    Icon: SettingsOutline,
    name: "General",
    description: "Identify your instances and get key details.",
    href: `/general/`,
  },
  email: {
    Icon: MailOutline,
    name: "Email",
    description: "Configure your SMTP controls.",
    href: `/email/`,
  },
  workspace: {
    Icon: WorkspaceOutline,
    name: "Workspaces",
    description: "Manage all workspaces on this instance.",
    href: `/workspace/`,
  },
  authentication: {
    Icon: LockOutline,
    name: "Authentication",
    description: "Configure authentication modes.",
    href: `/authentication/`,
  },
  ai: {
    Icon: AiStarFourOutline,
    name: "Artificial intelligence",
    // i18n-ignore: this whole menu is only in English
    description: "Offer a key that workspaces can use.",
    href: `/ai/`,
  },
  payments: {
    Icon: CardOutline,
    name: "Payments",
    // i18n-ignore: this whole menu is only in English
    description: "Let clients pay invoices online.",
    href: `/payments/`,
  },
  image: {
    Icon: ImageOutline,
    name: "Images in Libertino",
    description: "Allow third-party image libraries.",
    href: `/image/`,
  },
};
