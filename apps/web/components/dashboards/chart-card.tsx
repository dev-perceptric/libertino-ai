/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { attachClosestEdge, extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ArrowLeftOutline, DeleteOutline, EditOutline, MoveHorizontalOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TDashboardItem, TReportPage } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useReport } from "@/hooks/use-reports";
// local imports
import { ChartView } from "./chart-view";
import { COLUMNS, isReportChart, useChartTitle } from "./helper";
import { ReportChartView } from "./report-chart-card";

const DRAG_TYPE = "DASHBOARD_CHART";

// On a narrow page there are two columns instead of four
const WIDTHS: Record<number, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-2 @2xl:col-span-3",
  4: "col-span-2 @2xl:col-span-4",
};

export type TChartActions = {
  onSelect: (id: string) => void;
  onMove: (id: string, targetId: string, side: "before" | "after") => void;
  onResize: (id: string, width: number) => void;
  onRemove: (id: string) => void;
};

type Props = {
  workspaceSlug: string;
  chart: TDashboardItem;
  /** The period and filters of the whole dashboard */
  choices: TReportPage;
  /** The chart before this one, to move in front of */
  previousId?: string;
  isSelected: boolean;
  /** Only while someone changes the dashboard */
  actions?: TChartActions;
};

export function ChartCard(props: Props) {
  const { workspaceSlug, chart, choices, previousId, isSelected, actions } = props;
  // refs
  const cardRef = useRef<HTMLElement>(null);
  const isResizing = useRef(false);
  // states
  const [isDragging, setIsDragging] = useState(false);
  const [dropSide, setDropSide] = useState<"before" | "after" | undefined>();
  // hooks
  const { t } = useTranslation();
  const getTitle = useChartTitle();
  const { data: report } = useReport(workspaceSlug, isReportChart(chart) ? chart.report_id : undefined);
  // derived values
  const { id, width } = chart;
  const title = isReportChart(chart)
    ? chart.name || report?.name || t("dashboards.report.title")
    : getTitle(chart, Boolean(choices.period));
  const isNumber = isReportChart(chart) ? report?.definition.chart.kind === "number" : chart.kind === "number";
  const isEditing = Boolean(actions);
  const onMove = actions?.onMove;

  useEffect(() => {
    const element = cardRef.current;
    if (!element || !onMove) return;
    const getSide = (data: Record<string | symbol, unknown>) =>
      extractClosestEdge(data) === "left" ? "before" : "after";
    return combine(
      draggable({
        element,
        canDrag: () => !isResizing.current,
        getInitialData: () => ({ type: DRAG_TYPE, id }),
        onDragStart: () => setIsDragging(true),
        onDrop: () => setIsDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => source.data.type === DRAG_TYPE && source.data.id !== id,
        getData: ({ input }) => attachClosestEdge({ id }, { input, element, allowedEdges: ["left", "right"] }),
        onDrag: ({ self }) => setDropSide(getSide(self.data)),
        onDragLeave: () => setDropSide(undefined),
        onDrop: ({ self, source }) => {
          setDropSide(undefined);
          onMove(String(source.data.id), id, getSide(self.data));
        },
      })
    );
  }, [id, onMove]);

  /** Follow the pointer, one column at a time. */
  const handleResize = (e: PointerEvent) => {
    const card = cardRef.current;
    const grid = card?.parentElement;
    if (!isResizing.current || !card || !grid) return;
    const style = getComputedStyle(grid);
    const columns = style.gridTemplateColumns.split(" ").length;
    const gap = parseFloat(style.columnGap) || 0;
    const column = (grid.clientWidth + gap) / columns;
    const next = Math.round((e.clientX - card.getBoundingClientRect().left + gap) / column);
    const clamped = Math.min(Math.max(next, 1), columns, COLUMNS);
    if (clamped !== width) actions?.onResize(id, clamped);
  };

  const stopResizing = () => {
    isResizing.current = false;
  };

  return (
    <section
      ref={cardRef}
      aria-label={title}
      className={cn(
        "@container relative flex min-w-0 flex-col gap-3 rounded-lg border border-subtle bg-surface-1 p-4 transition-opacity",
        WIDTHS[width] ?? WIDTHS[2],
        isEditing && "cursor-grab",
        isSelected && "border-accent-strong ring-1 ring-accent-strong",
        isDragging && "opacity-50"
      )}
    >
      {dropSide && (
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 w-0.5 rounded-full bg-accent-primary",
            dropSide === "before" ? "-left-2.5" : "-right-2.5"
          )}
        />
      )}
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 className="min-w-0 text-body-sm-semibold break-words text-primary">{title}</h2>
        {actions && (
          <span className="-mx-1.5 flex shrink-0 items-center">
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("dashboards.actions.move_back", { name: title })}
              icon={<Icon icon={ArrowLeftOutline} />}
              disabled={!previousId}
              onClick={() => previousId && actions.onMove(id, previousId, "before")}
            />
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("dashboards.actions.change", { name: title })}
              aria-pressed={isSelected}
              icon={<Icon icon={EditOutline} />}
              onClick={() => actions.onSelect(id)}
            />
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t(width === COLUMNS ? "dashboards.actions.smaller" : "dashboards.actions.full_width", {
                name: title,
              })}
              icon={<Icon icon={MoveHorizontalOutline} />}
              onClick={() => actions.onResize(id, width === COLUMNS ? (isNumber ? 1 : 2) : COLUMNS)}
            />
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("dashboards.actions.remove", { name: title })}
              icon={<Icon icon={DeleteOutline} />}
              onClick={() => actions.onRemove(id)}
            />
          </span>
        )}
      </header>
      {isReportChart(chart) ? (
        <ReportChartView workspaceSlug={workspaceSlug} chart={chart} choices={choices} />
      ) : (
        <ChartView workspaceSlug={workspaceSlug} chart={chart} choices={choices} isEditing={isEditing} />
      )}
      {actions && (
        // The button above does the same for someone without a mouse
        <span
          aria-hidden
          data-resize
          className="group absolute inset-y-0 -right-1.5 flex w-3 cursor-ew-resize touch-none items-center justify-center"
          onPointerDown={(e) => {
            isResizing.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={handleResize}
          onPointerUp={stopResizing}
          onPointerCancel={stopResizing}
        >
          <span className="h-8 w-1 rounded-full bg-layer-3 transition-colors group-hover:bg-accent-primary" />
        </span>
      )}
    </section>
  );
}
