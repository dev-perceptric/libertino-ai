/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { useTheme } from "next-themes";
// plane imports
import type { TMilestone } from "@plane/types";

export type TMilestoneTone = "done" | "late" | "next" | "planned";

/** Where each milestone stands on this day. The first one that's still to come is next. */
export const getMilestoneTones = (milestones: TMilestone[], day: string) => {
  const next = milestones.find(({ state, date }) => state === "planned" && date >= day);
  const getTone = (milestone: TMilestone): TMilestoneTone => {
    if (milestone.state === "done") return "done";
    if (milestone.date < day) return "late";
    return milestone === next ? "next" : "planned";
  };
  return new Map(milestones.map((milestone) => [milestone.id, getTone(milestone)]));
};

/** The colours people pick are made for light backgrounds, so dark mode gets a lighter one. */
export const useMilestoneColor = () => {
  const { resolvedTheme } = useTheme();
  const isDark = Boolean(resolvedTheme?.includes("dark"));
  return useCallback((color: string) => (isDark ? `color-mix(in oklab, ${color} 45%, white)` : color), [isDark]);
};
