/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { cn } from "@plane/utils";

/** One big number, and the small print that explains it. */
export function Answer(props: {
  title: string;
  notes: (string | false | undefined)[];
  isOver?: boolean;
  children?: ReactNode;
}) {
  const { title, notes, isOver, children } = props;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-subtle px-5 py-4">
      <p className={cn("text-h3-semibold tabular-nums", isOver ? "text-danger-primary" : "text-primary")}>{title}</p>
      {children}
      {notes.filter(Boolean).map((note) => (
        <p key={note || ""} className="text-body-xs-regular text-tertiary tabular-nums">
          {note}
        </p>
      ))}
    </div>
  );
}
