/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import * as React from "react";

export type PlaneLockupProps = React.ComponentPropsWithoutRef<"svg">;

// Libertino lockup: diamond mark plus wordmark. The export name is kept so existing imports keep working.
export function PlaneLockup({ width = "253", height = "53", className, color = "currentColor" }: PlaneLockupProps) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 253 53"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Libertino"
    >
      <rect x="9" y="9" width="35" height="35" rx="9" transform="rotate(45 26.5 26.5)" stroke={color} strokeWidth="6" />
      <text
        x="62"
        y="39"
        fill={color}
        fontFamily="Newsreader, Georgia, 'Times New Roman', serif"
        fontSize="40"
        letterSpacing="-0.5"
      >
        libertino
      </text>
    </svg>
  );
}
