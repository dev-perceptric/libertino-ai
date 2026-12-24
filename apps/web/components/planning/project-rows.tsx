/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
import { chunk } from "lodash-es";
// plane imports
import { ChevronDownOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPlanLength, TPlanProject, TProjectBar } from "@plane/types";
import { cn, dayNumber, sumLoads } from "@plane/utils";
// components
import { ProjectBar, useBarDetails } from "@/components/left-to-plan/project-bar";
// local imports
import { getCellId } from "./fill-cells";
import type { TPlanText } from "./helper";
import { ACTIVE, DAYS_IN_WEEK, getProjectColor, SIX_MONTHS } from "./helper";
import type { TPlanGroup } from "./use-plan-rows";

export const PROJECT_HEIGHT = 36;

type Props = {
  group: TPlanGroup;
  index: number;
  first: string;
  days: number;
  span: TPlanLength;
  isFolded: boolean;
  active?: number;
  activeLabel?: string;
  text: TPlanText;
  /** What's left of its hours that were sold. */
  bar: TProjectBar | undefined;
};

/** "Dec 1, 2026 – Jan 15, 2027", or the one day that's known. Null when the project has no dates. */
export const useProjectDates = (text: TPlanText) => {
  const { t } = useTranslation();
  return ({ first_day: first, last_day: last }: TPlanProject): string | null => {
    if (first && last) return text.formatRangeWithYear(first, last);
    if (first) return `${t("planning.fields.first_day")}: ${text.formatRangeWithYear(first, first)}`;
    return last && `${t("planning.fields.last_day")}: ${text.formatRangeWithYear(last, last)}`;
  };
};

/** Where the project's own days are on the board, in columns. Null when they're all somewhere else. */
const getProjectLine = (project: TPlanProject, first: string, days: number, daysInColumn: number) => {
  if (!project.first_day && !project.last_day) return null;
  const from = project.first_day ? Math.max(0, dayNumber(project.first_day) - dayNumber(first)) : 0;
  const until = project.last_day ? Math.min(days, dayNumber(project.last_day) - dayNumber(first) + 1) : days;
  return from < until ? { from: from / daysInColumn, columns: (until - from) / daysInColumn } : null;
};

/** The head of a project: its name, when it runs, and its hours per week. */
export const ProjectRow = memo(function ProjectRow(props: Props) {
  const { group, index, first, days, span, isFolded, active, activeLabel, text, bar } = props;
  const { project, loads } = group;
  // hooks
  const { t } = useTranslation();
  const getDates = useProjectDates(text);
  const getBarDetails = useBarDetails();
  // derived values
  const about = [project.name, getDates(project)].filter(Boolean).join(", ");
  const details = getBarDetails(bar);
  const isByWeek = span === SIX_MONTHS;
  const line = getProjectLine(project, first, days, isByWeek ? DAYS_IN_WEEK : 1);
  const Chevron = isFolded ? ChevronRightOutline : ChevronDownOutline;
  const hint = t(isFolded ? "planning.unfold" : "planning.fold", { name: project.name });

  return (
    <div
      role="row"
      aria-rowindex={index}
      data-row={project.id}
      className="relative flex border-b border-subtle bg-layer-1"
      style={{ height: PROJECT_HEIGHT }}
    >
      <div
        id={getCellId(project.id, -1)}
        role="rowheader"
        aria-colindex={1}
        aria-expanded={!isFolded}
        aria-label={active === -1 ? activeLabel : [about, ...details].join(", ")}
        data-name
        title={[about, ...details, hint].join("\n")}
        className={cn(
          "sticky left-0 z-[2] flex w-(--name) shrink-0 cursor-pointer items-center gap-2 border-r border-subtle bg-layer-1 px-3",
          active === -1 && ACTIVE
        )}
      >
        <Chevron className="size-4 shrink-0 text-tertiary" />
        <span
          aria-hidden="true"
          className={cn("size-2.5 shrink-0 rounded-full border-4 border-solid", getProjectColor(project.id))}
        />
        <span className="flex min-w-0 grow flex-col">
          <span className="truncate text-body-xs-semibold text-primary">{project.name}</span>
          {bar && <ProjectBar bar={bar} />}
        </span>
      </div>
      <div role="presentation" className="relative flex">
        {chunk(loads, DAYS_IN_WEEK).map((week, at) => {
          const { booked } = sumLoads(week);
          return (
            <span
              // The weeks never change places
              // oxlint-disable-next-line react/no-array-index-key
              key={at}
              role="gridcell"
              className="flex items-center border-r border-subtle px-1.5 text-caption-sm-medium text-secondary tabular-nums"
              style={{ width: `calc(var(--col) * ${isByWeek ? 1 : DAYS_IN_WEEK})` }}
            >
              {booked ? text.formatHours(booked) : ""}
            </span>
          );
        })}
        {line && (
          <span
            aria-hidden="true"
            className={cn("absolute bottom-0.5 h-1 rounded-full border-t-4", getProjectColor(project.id))}
            style={{ left: `calc(var(--col) * ${line.from})`, width: `calc(var(--col) * ${line.columns})` }}
          />
        )}
      </div>
    </div>
  );
});
