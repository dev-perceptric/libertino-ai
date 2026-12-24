/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { IconElement } from "../types/icon";

/**
 * propel: kept verbatim from the deleted in-repo Propel button so `EmptyState`'s public action
 * API is unchanged; `./action-button` maps these onto Propel's six variants.
 */
export type ButtonVariant =
  | "primary"
  | "error-fill"
  | "primary-outline"
  | "error-outline"
  | "success-outline"
  | "secondary"
  | "tertiary"
  | "ghost"
  | "link";

export type ActionButton = Omit<React.ComponentPropsWithoutRef<"button">, "children"> & {
  label: string;
  variant?: ButtonVariant;
  /** Rendered by the underlying `Button` before/after the label. */
  prependIcon?: IconElement;
  appendIcon?: IconElement;
  loading?: boolean;
  [key: `data-${string}`]: string | undefined;
};
