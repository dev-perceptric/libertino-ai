/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { EmptyStateCompact } from "./compact-empty-state";
import { EmptyStateDetailed } from "./detailed-empty-state";
import type { EmptyStateAssetKey } from "./figures/figure-by-asset";
import type { ActionButton } from "./types";

/**
 * @deprecated Use EmptyStateCompact or EmptyStateDetailed directly with assetKey for better type safety
 *
 * This wrapper component maintains backward compatibility for existing code.
 * For new code, prefer:
 * - EmptyStateCompact with assetKey for simple states
 * - EmptyStateDetailed with assetKey for detailed states
 */

type EmptyStateType = "detailed" | "simple";

export type EmptyStateProps = {
  title?: string;
  description?: string;
  actions?: ActionButton[];
  className?: string;
  rootClassName?: string;
  type?: EmptyStateType;
  assetKey?: EmptyStateAssetKey;
};

export function EmptyState({
  type = "detailed",
  assetKey,
  title,
  description,
  actions,
  className,
  rootClassName,
}: EmptyStateProps) {
  if (type === "simple") {
    return (
      <EmptyStateCompact
        assetKey={assetKey}
        title={title || description} // For simple type, use description as title if no title
        actions={actions}
        className={className}
        rootClassName={rootClassName}
      />
    );
  }

  return (
    <EmptyStateDetailed
      assetKey={assetKey}
      title={title}
      description={description}
      actions={actions}
      className={className}
      rootClassName={rootClassName}
    />
  );
}

EmptyState.displayName = "EmptyState";
