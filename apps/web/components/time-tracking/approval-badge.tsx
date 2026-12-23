/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TEntryApproval } from "@plane/types";

const VARIANTS = {
  open: "neutral",
  waiting: "brand",
  approved: "success",
  sent_back: "warning",
} as const satisfies Record<TEntryApproval, string>;

/** How far hours are: not sent yet, waiting, sent back or approved. */
export function ApprovalBadge(props: { approval: TEntryApproval }) {
  const { approval } = props;
  // hooks
  const { t } = useTranslation();
  return <Badge variant={VARIANTS[approval]} size="sm" label={t(`time_weeks.approval.${approval}`)} />;
}
