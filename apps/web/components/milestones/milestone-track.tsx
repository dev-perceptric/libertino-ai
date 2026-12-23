/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
// plane imports
import { TickOutline, WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// components
import { daysUntil, useDates } from "@/components/project-overview/helper";
// local imports
import { useMilestoneColor } from "./helper";
import type { TMilestoneTone } from "./helper";

export type TMilestonePoint = {
  id: string;
  name: string;
  date: string;
  color: string;
  tone: TMilestoneTone;
  /** More about it, a line each */
  details?: string[];
  action?: ReactNode;
};

function PointMarker(props: { tone: TMilestoneTone; color: string }) {
  const { tone, color } = props;
  // hooks
  const getColor = useMilestoneColor();

  if (tone === "late")
    return (
      <span className="grid size-5 shrink-0 place-items-center text-danger-primary">
        <WarningTriangleOutline className="size-4.5" />
      </span>
    );

  return (
    <span
      className="grid size-5 shrink-0 place-items-center rounded-full border-2 text-white"
      style={{ borderColor: getColor(color), backgroundColor: tone === "done" ? color : undefined }}
    >
      {tone === "done" && <TickOutline className="size-3" />}
      {tone === "next" && <span className="size-2 rounded-full" style={{ backgroundColor: getColor(color) }} />}
    </span>
  );
}

/**
 * Milestones on one line, from first to last. A list from top to bottom where there's little room, and a line
 * that scrolls inside itself when there are many.
 */
export function MilestoneTrack(props: { label: string; points: TMilestonePoint[] }) {
  const { label, points } = props;
  // refs
  const listRef = useRef<HTMLOListElement>(null);
  // states
  const [isScrollable, setIsScrollable] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const currentId = points.find(({ tone }) => tone === "late" || tone === "next")?.id;

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(() => setIsScrollable(list.scrollWidth > list.clientWidth));
    observer.observe(list);
    return () => observer.disconnect();
  }, [points.length]);

  // Open at what's going on now, not at what's done long ago
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>("[data-current]");
    if (list && current) list.scrollLeft = current.offsetLeft - list.clientWidth / 3;
  }, [currentId]);

  const getStatus = (point: TMilestonePoint) => {
    if (point.tone === "late") return t("project_milestones.days_late", { count: -daysUntil(point.date) });
    if (point.tone === "done") return t("project_milestones.done");
    return point.tone === "next" ? t("project_milestones.next") : null;
  };

  return (
    <div className="@container">
      <ol
        ref={listRef}
        aria-label={label}
        // Without this, a line that scrolls is out of reach for the keyboard
        tabIndex={isScrollable ? 0 : undefined}
        className="relative flex flex-col rounded-md outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid @lg:snap-x @lg:snap-mandatory @lg:flex-row @lg:overflow-x-auto @lg:scroll-px-1 @lg:-mx-1 @lg:p-1"
      >
        {points.map((point, index) => {
          const status = getStatus(point);
          return (
            <li
              key={point.id}
              data-current={point.id === currentId || undefined}
              className="relative flex gap-3 pb-5 last:pb-0 @lg:min-w-48 @lg:flex-1 @lg:snap-start @lg:flex-col @lg:gap-2 @lg:pr-4 @lg:pb-0"
            >
              {index < points.length - 1 && (
                <span
                  aria-hidden
                  className="absolute top-6 bottom-1 left-2.25 border-l-2 border-strong @lg:top-2.25 @lg:right-1 @lg:bottom-auto @lg:left-6 @lg:border-t-2 @lg:border-l-0"
                />
              )}
              <PointMarker tone={point.tone} color={point.color} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-start gap-1">
                  <span
                    title={point.name}
                    className="min-w-0 flex-1 text-body-xs-medium break-words text-primary @lg:line-clamp-2"
                  >
                    {point.name}
                  </span>
                  {/* Taller than a line of text, which shouldn't push the date down */}
                  {point.action && <span className="-my-1 shrink-0">{point.action}</span>}
                </div>
                <span className="flex flex-wrap gap-x-1.5 text-caption-md-regular text-secondary">
                  <span>{formatDate(point.date)}</span>{" "}
                  {status && (
                    <span className={cn("font-medium", { "text-danger-primary": point.tone === "late" })}>
                      {status}
                    </span>
                  )}
                </span>
                {point.details?.map((detail) => (
                  <span key={detail} className="text-caption-md-regular break-words text-tertiary">
                    {detail}
                  </span>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
