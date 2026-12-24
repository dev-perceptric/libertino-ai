/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TProposalState } from "@plane/types";

const VARIANTS: Readonly<Record<TProposalState, BadgeProps["variant"]>> = {
  draft: "neutral",
  sent: "info",
  accepted: "success",
  declined: "danger",
  changes: "warning",
  expired: "warning",
  closed: "neutral",
  replaced: "neutral",
};

/** Where a proposal stands. */
export function ProposalStateBadge({ state }: { state: TProposalState }) {
  // hooks
  const { t } = useTranslation();
  return <Badge variant={VARIANTS[state]} size="sm" label={t(`proposals.state.${state}`)} />;
}
