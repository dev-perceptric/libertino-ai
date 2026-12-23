/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// hooks
import { createOpener } from "@/hooks/create-opener";

type TRepeatTarget = {
  projectId: string;
  issueId: string;
  name: string;
  /** Runs once the lists show the new rule. */
  onSaved?: () => void;
};

/** Asks when a work item repeats. Also changes a rule that's there. */
export const repeatDialog = createOpener<TRepeatTarget>();
