/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { cn } from "@plane/utils";

/** A strip of numbers. Hold `StatTile`s. */
export function StatTiles(props: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] overflow-hidden rounded-lg border border-subtle">
      {props.children}
    </dl>
  );
}

export function StatTile(props: { label: string; value: ReactNode; children?: ReactNode; isAlert?: boolean }) {
  const { label, value, children, isAlert } = props;
  return (
    <div className="-mr-px -mb-px flex min-w-0 flex-col gap-0.5 border-r border-b border-subtle px-4 py-3.5">
      <dt className="text-caption-md-regular text-tertiary">{label}</dt>
      <dd className="flex min-h-7 items-center text-h5-semibold text-primary tabular-nums">{value}</dd>
      {children && (
        <dd className={cn("text-caption-md-regular", isAlert ? "text-danger-primary" : "text-tertiary")}>{children}</dd>
      )}
    </div>
  );
}
