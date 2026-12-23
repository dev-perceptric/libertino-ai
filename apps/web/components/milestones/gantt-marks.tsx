/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { groupBy } from "lodash-es";
import { observer } from "mobx-react";
// plane imports
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { FlagOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// components
import { HEADER_HEIGHT } from "@/components/gantt-chart/constants";
import { getPositionFromDate } from "@/components/gantt-chart/views/helpers";
import { useDates } from "@/components/project-overview/helper";
import { parseDay } from "@/components/time-tracking/helper";
// hooks
import { useMilestones } from "@/hooks/use-milestones";
import { useTimeLineChartStore } from "@/hooks/use-timeline-chart";
// local imports
import { useMilestoneColor } from "./helper";

const MAX_LABEL_WIDTH = 180;
/** Room for the flag alone */
const MIN_LABEL_WIDTH = 22;

type Props = { workspaceSlug: string | undefined; projectId: string | undefined };

/** A line through the chart on the day of each milestone. Goes inside a chart, which knows where a day is. */
export const GanttMilestoneMarks = observer(function GanttMilestoneMarks(props: Props) {
  const { workspaceSlug, projectId } = props;
  // hooks
  const { data } = useMilestones(workspaceSlug, projectId);
  const { currentViewData } = useTimeLineChartStore();
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const getColor = useMilestoneColor();

  if (!data?.milestones.length || !currentViewData) return null;

  const { startDate, endDate, dayWidth } = currentViewData.data;
  // Milestones on the same day share one line
  const marks = Object.entries(groupBy(data.milestones, "date"))
    .filter(([day]) => parseDay(day) >= startDate && parseDay(day) <= endDate)
    .map(([day, milestones]) => ({
      day,
      color: getColor(milestones[0].color),
      names: milestones.map(({ name }) => name).join(", "),
      position: getPositionFromDate(currentViewData, day, 0) + dayWidth / 2,
    }));

  return (
    <ul
      aria-label={t("project_milestones.title")}
      className="pointer-events-none absolute bottom-0 left-0 w-0"
      style={{ top: `${HEADER_HEIGHT}px` }}
    >
      {marks.map(({ day, color, names, position }, index) => {
        const room = (marks[index + 1]?.position ?? Infinity) - position;
        return (
          <li
            key={day}
            className="absolute inset-y-0 flex flex-col justify-end"
            style={{ left: `${position}px`, color }}
          >
            <span aria-hidden className="absolute inset-y-0 left-0 border-l border-dashed border-current" />
            {/* At the bottom, where it covers the least work */}
            <Tooltip label={`${names}, ${formatDate(day)}`} layout="stacked">
              <span
                className="pointer-events-auto sticky bottom-0 flex h-5.5 w-max items-center gap-1 rounded-r-sm bg-surface-1 px-1"
                style={{
                  maxWidth: `${Math.min(MAX_LABEL_WIDTH, Math.max(MIN_LABEL_WIDTH, room - 2))}px`,
                }}
              >
                <FlagOutline className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate text-caption-sm-medium text-primary">{names}</span>
              </span>
            </Tooltip>
            <span className="sr-only">{formatDate(day)}</span>
          </li>
        );
      })}
    </ul>
  );
});
