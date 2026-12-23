/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TTimeOffKind } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { KIND_COLORS, KIND_ICONS } from "./helper";

/** The icon of a kind on its color. The name always stands next to it. */
export function KindIcon(props: { kind: Pick<TTimeOffKind, "color" | "icon">; size?: "sm" | "md" }) {
  const { kind, size = "md" } = props;
  const Icon = KIND_ICONS[kind.icon];

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md",
        size === "sm" ? "size-6" : "size-8",
        KIND_COLORS[kind.color]
      )}
    >
      <Icon className={size === "sm" ? "size-3.5" : "size-4"} />
    </span>
  );
}
