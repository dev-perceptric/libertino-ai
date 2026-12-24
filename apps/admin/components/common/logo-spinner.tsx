/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The Libertino mark, turning a quarter at a time. It follows the text color, so it fits every theme. */
export function LogoSpinner() {
  return (
    <div className="flex items-center justify-center text-primary">
      <svg className="size-9 animate-mark" viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect
          x="8"
          y="8"
          width="36"
          height="36"
          rx="9"
          transform="rotate(45 26 26)"
          stroke="currentColor"
          strokeWidth="5"
        />
      </svg>
    </div>
  );
}
