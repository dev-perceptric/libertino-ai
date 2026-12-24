/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TContactPortal, TContactStage } from "@plane/types";

/** The key of what a person's badge says. */
export const PORTAL_TEXTS: Readonly<Record<TContactPortal, string>> = {
  joined: "contacts.portal.joined",
  invited: "contacts.portal.invited",
  none: "contacts.portal.none",
};

export const CONTACT_STAGES: readonly TContactStage[] = ["lead", "client", "past", "none"];

export const isContactStage = (value: string | null): value is TContactStage =>
  CONTACT_STAGES.some((stage) => stage === value);
