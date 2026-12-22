/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { LinearProgress } from "@makeplane/propel/components/linear-progress";

// From here on, a budget is almost used up. The server says the same
const NEARLY = 0.8;

/** How much is used. The words next to it say the same, so it needs a name for people who can't see it. */
export function BudgetBar(props: { used: number; total: number; label: string; size?: "sm" | "md" }) {
  const { used, total, label, size = "sm" } = props;
  const share = total > 0 ? used / total : 0;
  return (
    <LinearProgress
      value={Math.min(100, share * 100)}
      size={size}
      variant={share > 1 ? "danger" : share >= NEARLY ? "warning" : "brand"}
      showValue={false}
      aria-label={label}
    />
  );
}
