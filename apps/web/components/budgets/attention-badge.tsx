/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TBudget } from "@plane/types";

const VARIANTS = { over: "danger", nearly: "warning", past_end: "warning" } as const;

/** Why a budget needs a look, or that it's finished. Nothing when all is well. */
export function AttentionBadge(props: { budget: Pick<TBudget, "state" | "attention"> }) {
  const { state, attention } = props.budget;
  const { t } = useTranslation();

  if (state === "finished") return <Badge variant="neutral" size="sm" label={t("budgets.attention.finished")} />;
  if (!attention) return null;
  return <Badge variant={VARIANTS[attention]} size="sm" label={t(`budgets.attention.${attention}`)} />;
}
