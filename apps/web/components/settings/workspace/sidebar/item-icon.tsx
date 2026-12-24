/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { IconGlyph } from "@makeplane/propel/components/icon";
import {
  ApproverOutline,
  AiStar1Outline,
  AutoReminderOutline,
  BuildingOutline,
  CalendarOutline,
  CardOutline,
  ClockOutline,
  DollarOutline,
  ExportOutline,
  HistoryOutline,
  FileOutline,
  GlobeOutline,
  MembersOutline,
  ModuleOutline,
  NumberedListOutline,
  ReceiptOutline,
  ReleaseTagOutline,
  RestoreOutline,
  RequestOutline,
  TemplatesOutline,
  TriggerOutline,
  WebhooksOutline,
} from "@makeplane/propel/icons";
// plane imports
import type { ISvgIcons } from "@plane/blocks/icons";
import type { TWorkspaceSettingsTabs } from "@plane/types";

export const WORKSPACE_SETTINGS_ICONS: Record<TWorkspaceSettingsTabs, IconGlyph | React.FC<ISvgIcons>> = {
  general: BuildingOutline,
  members: MembersOutline,
  export: ExportOutline,
  "client-portal": RequestOutline,
  prices: ReleaseTagOutline,
  sales: DollarOutline,
  "project-templates": TemplatesOutline,
  ai: AiStar1Outline,
  webhooks: WebhooksOutline,
  modules: ModuleOutline,
  numbers: NumberedListOutline,
  "working-hours": ClockOutline,
  holidays: CalendarOutline,
  time: HistoryOutline,
  approvals: ApproverOutline,
  documents: FileOutline,
  automations: TriggerOutline,
  "time-off": GlobeOutline,
  billing: ReceiptOutline,
  "online-payments": CardOutline,
  reminders: AutoReminderOutline,
  "deleted-items": RestoreOutline,
};
