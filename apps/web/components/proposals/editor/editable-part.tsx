/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { attachClosestEdge, extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  ChevronDownOutline,
  ChevronUpOutline,
  HideOutline,
  ShowOutline,
  MoreHorizontalOutline,
} from "@makeplane/propel/icons";
import { DragHandle } from "@plane/blocks/common";
import { useTranslation } from "@plane/i18n";
import type { TProposalPart, TProposalPartId } from "@plane/types";
import { cn } from "@plane/utils";

const PART = "proposal-part";
const MAX_HEADING = 200;

export type TEdge = "top" | "bottom";

type Props = {
  part: TProposalPart;
  /** Counted from one */
  place: number;
  count: number;
  onHeading: (title: string) => void;
  onMove: (by: -1 | 1) => void;
  onDrop: (id: TProposalPartId, edge: TEdge) => void;
  onHide: (isHidden: boolean) => void;
  children: ReactNode;
};

/** One part of the page, with a handle to drag it and a menu that does the same by keyboard. */
export function EditablePart(props: Props) {
  const { part, place, count, onHeading, onMove, onDrop, onHide, children } = props;
  // states
  const [handle, setHandle] = useState<HTMLElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [edge, setEdge] = useState<TEdge | undefined>();
  // refs
  const sectionRef = useRef<HTMLElement>(null);
  const dropRef = useRef(onDrop);
  useEffect(() => {
    dropRef.current = onDrop;
  }, [onDrop]);
  // hooks
  const { t } = useTranslation();
  // derived values
  const standard = t(`proposals.parts.${part.id}`);
  const name = part.title || standard;

  useEffect(() => {
    const element = sectionRef.current;
    if (!element || !handle) return;
    return combine(
      draggable({
        element,
        dragHandle: handle,
        getInitialData: () => ({ type: PART, id: part.id }),
        onDragStart: () => setIsDragging(true),
        onDrop: () => setIsDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data.type === PART && source.data.id !== part.id,
        getData: ({ input }) => attachClosestEdge({}, { input, element, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self }) => setEdge((extractClosestEdge(self.data) as TEdge | null) ?? undefined),
        onDragLeave: () => setEdge(undefined),
        onDrop: ({ self, source }) => {
          setEdge(undefined);
          const closest = extractClosestEdge(self.data) as TEdge | null;
          // Only parts of this page can land here, see `canDrop`
          if (closest) dropRef.current(source.data.id as TProposalPartId, closest);
        },
      })
    );
  }, [part.id, handle]);

  return (
    <section
      ref={sectionRef}
      aria-label={name}
      tabIndex={-1}
      className={cn(
        "relative flex flex-col gap-2 outline-none",
        isDragging && "opacity-50",
        edge && "before:absolute before:inset-x-0 before:h-0.5 before:bg-accent-primary",
        edge === "top" && "before:-top-4",
        edge === "bottom" && "before:-bottom-4"
      )}
    >
      <div className="flex items-center gap-1">
        <span className="-ml-7 hidden w-6 shrink-0 @xl:block pointer-coarse:hidden">
          <DragHandle
            ref={setHandle}
            aria-label={t("proposals.editor.drag", { part: name })}
            className="bg-transparent hover:bg-layer-transparent-hover"
          />
        </span>
        <input
          aria-label={t("proposals.editor.heading", { part: standard })}
          placeholder={standard}
          maxLength={MAX_HEADING}
          value={part.title}
          onChange={(e) => onHeading(e.target.value)}
          className={cn(
            "-ml-2 min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 text-h5-semibold text-primary outline-none placeholder:text-primary hover:bg-layer-transparent-hover focus:bg-transparent focus:outline-2 focus:outline-accent-strong focus:outline-solid focus:placeholder:text-placeholder",
            part.is_hidden && "text-tertiary placeholder:text-tertiary"
          )}
        />
        {part.is_hidden && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("proposals.editor.show")}
            onClick={() => {
              onHide(false);
              // This button goes away
              sectionRef.current?.focus({ preventScroll: true });
            }}
          />
        )}
        <Menu>
          <MenuTrigger
            render={
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("proposals.editor.options", { part: name })}
                icon={<Icon icon={MoreHorizontalOutline} />}
              />
            }
          />
          <MenuContent side="bottom" align="end">
            {place > 1 && (
              <MenuItem
                icon={<Icon icon={ChevronUpOutline} />}
                label={t("proposals.editor.move_up")}
                onClick={() => onMove(-1)}
              />
            )}
            {place < count && (
              <MenuItem
                icon={<Icon icon={ChevronDownOutline} />}
                label={t("proposals.editor.move_down")}
                onClick={() => onMove(1)}
              />
            )}
            {/* Without a price there's nothing to accept */}
            {part.id !== "price" && (
              <MenuItem
                icon={<Icon icon={part.is_hidden ? ShowOutline : HideOutline} />}
                label={t(part.is_hidden ? "proposals.editor.show" : "proposals.editor.hide")}
                onClick={() => onHide(!part.is_hidden)}
              />
            )}
          </MenuContent>
        </Menu>
      </div>
      {part.is_hidden ? (
        <p className="text-body-sm-regular text-tertiary">{t("proposals.editor.hidden")}</p>
      ) : (
        <div className="flex flex-col gap-3">{children}</div>
      )}
    </section>
  );
}
