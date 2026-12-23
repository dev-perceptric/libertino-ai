/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TRuleRunState, TRuleState } from "@plane/types";

const RULE_VARIANTS = { on: "success", off: "neutral", paused: "warning" } as const satisfies Record<
  TRuleState,
  string
>;
const RUN_VARIANTS = {
  waiting: "info",
  done: "success",
  skipped: "neutral",
  failed: "danger",
} as const satisfies Record<TRuleRunState, string>;

export function RuleStateBadge({ state }: { state: TRuleState }) {
  // plane hooks
  const { t } = useTranslation();

  return <Badge variant={RULE_VARIANTS[state]} size="sm" label={t(`automation_rules.state.${state}`)} />;
}

export function RunStateBadge({ state }: { state: TRuleRunState }) {
  // plane hooks
  const { t } = useTranslation();

  return <Badge variant={RUN_VARIANTS[state]} size="sm" label={t(`automation_rules.runs.state.${state}`)} />;
}
