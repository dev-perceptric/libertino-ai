/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// services
import { NotificationSwitchesService } from "@/services/notification-switches.service";

const notificationSwitchesService = new NotificationSwitchesService();

/** Which messages about new kinds of records the reader wants. Guests have none. */
export const useNotificationSwitches = (workspaceSlug: string | undefined) =>
  useSWR(workspaceSlug ? `NOTIFICATION_SWITCHES_${workspaceSlug}` : null, () =>
    notificationSwitchesService.list(workspaceSlug ?? "")
  );
