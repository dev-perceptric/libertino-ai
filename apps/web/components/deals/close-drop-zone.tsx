/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { CloseCircleOutline, TickCircleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// components
import { useGroupDropTarget } from "@/components/base-layouts/hooks/use-group-drop-target";

type TResult = "won" | "lost";

const ICONS = { won: TickCircleOutline, lost: CloseCircleOutline } as const satisfies Record<TResult, unknown>;

function Zone(props: { result: TResult; onDrop: (dealId: string) => void }) {
  const { result, onDrop } = props;
  // hooks
  const { t } = useTranslation();
  const { groupRef, isDraggingOver } = useGroupDropTarget({ groupId: result, enableDragDrop: true, onDrop });

  return (
    <div
      ref={groupRef}
      className={cn(
        "flex flex-1 items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-surface-1 px-4 py-5 text-body-sm-medium",
        isDraggingOver ? "border-accent-strong text-primary" : "border-strong text-secondary"
      )}
    >
      <Icon icon={ICONS[result]} />
      {t(`deals.stages.${result}`)}
    </div>
  );
}

/** Two places to drop a deal that ended. They only show while someone drags, over the bottom of the board. */
export function CloseDropZones(props: { onWon: (dealId: string) => void; onLost: (dealId: string) => void }) {
  const { onWon, onLost } = props;
  // states
  const [isDragging, setIsDragging] = useState(false);

  useEffect(
    () => monitorForElements({ onDragStart: () => setIsDragging(true), onDrop: () => setIsDragging(false) }),
    []
  );

  return (
    // They're always there: something that appears under the pointer can end the drag
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-4 z-10 px-page-x transition-opacity motion-reduce:transition-none",
        !isDragging && "opacity-0"
      )}
    >
      <div className={cn("mx-auto flex max-w-xl gap-3", isDragging && "pointer-events-auto")}>
        <Zone result="won" onDrop={onWon} />
        <Zone result="lost" onDrop={onLost} />
      </div>
    </div>
  );
}
