/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { attachClosestEdge, extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
// plane imports
import { TableRow } from "@makeplane/propel/components/table";
import { cn } from "@plane/utils";

const ROW = "budget-line-row";

type Props = {
  rowKey: string;
  isTitle?: boolean;
  isDimmed?: boolean;
  /** Not for people who can only look */
  canMove: boolean;
  onDrop: (key: string, targetKey: string, edge: "top" | "bottom") => void;
  /** Gets the ref for the handle to drag it with */
  children: (setHandle: (element: HTMLElement | null) => void) => ReactNode;
};

/** A row that can be dragged by its handle. */
export function LineRow(props: Props) {
  const { rowKey, isTitle, isDimmed, canMove, onDrop, children } = props;
  // states
  const [handle, setHandle] = useState<HTMLElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [edge, setEdge] = useState<"top" | "bottom" | undefined>();
  // refs
  const rowRef = useRef<HTMLTableRowElement>(null);
  const dropRef = useRef(onDrop);
  useEffect(() => {
    dropRef.current = onDrop;
  }, [onDrop]);

  useEffect(() => {
    const element = rowRef.current;
    if (!element || !handle || !canMove) return;
    return combine(
      draggable({
        element,
        dragHandle: handle,
        getInitialData: () => ({ type: ROW, key: rowKey }),
        onDragStart: () => setIsDragging(true),
        onDrop: () => setIsDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data.type === ROW && source.data.key !== rowKey,
        getData: ({ input }) => attachClosestEdge({}, { input, element, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data) as "top" | "bottom"),
        onDragLeave: () => setEdge(undefined),
        onDrop: ({ self, source }) => {
          setEdge(undefined);
          const closest = extractClosestEdge(self.data) as "top" | "bottom" | null;
          if (closest) dropRef.current(String(source.data.key), rowKey, closest);
        },
      })
    );
  }, [rowKey, handle, canMove]);

  return (
    <TableRow
      ref={rowRef}
      section={isTitle}
      render={
        <tr
          className={cn(
            (isDragging || isDimmed) && "[&>td]:opacity-50",
            edge === "top" && "[&>td]:shadow-[inset_0_2px_0_var(--border-color-accent-strong)]",
            edge === "bottom" && "[&>td]:shadow-[inset_0_-2px_0_var(--border-color-accent-strong)]"
          )}
        />
      }
    >
      {children(setHandle)}
    </TableRow>
  );
}
