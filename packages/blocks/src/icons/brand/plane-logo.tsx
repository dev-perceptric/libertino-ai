/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import * as React from "react";

export type PlaneLogoProps = React.ComponentPropsWithoutRef<"svg">;

// Libertino mark: a rounded diamond outline. The export name is kept so existing imports keep working.
export function PlaneLogo({ width = "52", height = "52", className, color = "currentColor" }: PlaneLogoProps) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 52 52"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Libertino"
    >
      <rect x="8" y="8" width="36" height="36" rx="9" transform="rotate(45 26 26)" stroke={color} strokeWidth="6" />
    </svg>
  );
}
