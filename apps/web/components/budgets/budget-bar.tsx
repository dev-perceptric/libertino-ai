/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { LinearProgress } from "@makeplane/propel/components/linear-progress";

// From this percentage on, a budget is almost used up. The server says the same
const NEARLY = 80;

/** How much is used. The words next to it say the same, so it needs a name for people who can't see it. */
export function BudgetBar(props: {
  used: number;
  total: number;
  label: string;
  size?: "sm" | "md";
  /** When to turn yellow, for a budget with a warning of its own. */
  nearly?: number;
}) {
  const { used, total, label, size = "sm", nearly = NEARLY } = props;
  // More hours were taken before than this month has, so anything is too much
  const share = total > 0 ? used / total : Number(used > 0 || total < 0) * 2;
  return (
    <LinearProgress
      value={Math.min(100, share * 100)}
      size={size}
      variant={share > 1 ? "danger" : share * 100 >= nearly ? "warning" : "brand"}
      showValue={false}
      aria-label={label}
    />
  );
}
