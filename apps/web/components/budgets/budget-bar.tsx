/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { LinearProgress } from "@makeplane/propel/components/linear-progress";

// From this percentage on, a budget is almost used up. The server says the same
const NEARLY = 80;

/** Stripes in the color of the page, so this part differs from the rest without a color of its own. */
const STRIPES = "repeating-linear-gradient(135deg, var(--background-color-surface-1) 0 2px, transparent 2px 5px)";

type Props = {
  used: number;
  total: number;
  label: string;
  size?: "sm" | "md";
  /** When to turn yellow, for a budget with a warning of its own. */
  nearly?: number;
  /** How many of the used hours still need a yes. */
  waitingMinutes?: number;
};

/** How much is used. The words next to it say the same, so it needs a name for people who can't see it. */
export function BudgetBar(props: Props) {
  const { used, total, label, size = "sm", nearly = NEARLY, waitingMinutes = 0 } = props;
  // More hours were taken before than this month has, so anything is too much
  const share = total > 0 ? used / total : Number(used > 0 || total < 0) * 2;
  const waitingShare = total > 0 ? Math.min(waitingMinutes, used) / Math.max(used, total) : 0;
  const filled = Math.min(100, share * 100);
  return (
    <span className="relative block">
      <LinearProgress
        value={filled}
        size={size}
        variant={share > 1 ? "danger" : share * 100 >= nearly ? "warning" : "brand"}
        showValue={false}
        aria-label={label}
      />
      {waitingShare > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 rounded-e-full"
          style={{
            insetInlineStart: `${filled - waitingShare * 100}%`,
            width: `${waitingShare * 100}%`,
            backgroundImage: STRIPES,
          }}
        />
      )}
    </span>
  );
}
