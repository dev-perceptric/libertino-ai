/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { groupBy } from "lodash-es";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { FlagOutline, TickOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TMilestone } from "@plane/types";
// hooks
import { useMilestones } from "@/hooks/use-milestones";
// local imports
import { useMilestoneColor } from "./helper";
import { MilestoneDialog } from "./milestone-dialog";

/** What still leaves room for the work of that day */
const MAX_MARKS = 2;

export type TCalendarMilestones = {
  byDay: Record<string, TMilestone[]>;
  /** Only for people who can change them. */
  onOpen?: (milestone: TMilestone) => void;
};

/** The project's milestones for a calendar, and the dialog that opens from a mark. */
export const useCalendarMilestones = (
  workspaceSlug: string | undefined,
  projectId: string | undefined
): TCalendarMilestones & { dialog: ReactNode } => {
  // states
  const [form, setForm] = useState<{ isOpen: boolean; milestone?: TMilestone }>({ isOpen: false });
  // hooks
  const { data, canEdit, mutate } = useMilestones(workspaceSlug, projectId);
  const byDay = useMemo(() => groupBy(data?.milestones, "date"), [data]);

  if (!data || !canEdit || !workspaceSlug || !projectId) return { byDay, dialog: null };

  return {
    byDay,
    onOpen: (milestone) => setForm({ isOpen: true, milestone }),
    dialog: (
      <MilestoneDialog
        isOpen={form.isOpen}
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        clients={data.clients}
        milestone={form.milestone}
        onClose={() => setForm({ ...form, isOpen: false })}
        onSaved={() => void mutate()}
      />
    ),
  };
};

const FOCUS_RING =
  "outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid";

function CalendarMark(props: { milestone: TMilestone; onOpen: TCalendarMilestones["onOpen"] }) {
  const { milestone, onOpen } = props;
  // hooks
  const { t } = useTranslation();
  const getColor = useMilestoneColor();
  const content = (
    <>
      <FlagOutline className="size-3.5 shrink-0" style={{ color: getColor(milestone.color) }} />
      <span className="min-w-0 truncate text-caption-md-medium text-primary">{milestone.name}</span>
      {milestone.state === "done" && (
        <TickOutline
          role="img"
          aria-label={t("project_milestones.done")}
          className="size-3.5 shrink-0 text-success-primary"
        />
      )}
    </>
  );
  const className = "flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left md:h-6";

  if (!onOpen) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      title={milestone.name}
      className={`${className} hover:bg-layer-transparent-hover ${FOCUS_RING}`}
      onClick={() => onOpen(milestone)}
    >
      {content}
    </button>
  );
}

/** The milestones of one day, above its work items. */
export function CalendarMilestones(props: {
  milestones: TMilestone[] | undefined;
  onOpen: TCalendarMilestones["onOpen"];
  showAll?: boolean;
}) {
  const { milestones, onOpen, showAll } = props;
  // states
  const [isExpanded, setIsExpanded] = useState(false);
  // hooks
  const { t } = useTranslation();

  if (!milestones?.length) return null;

  const shown = showAll || isExpanded ? milestones : milestones.slice(0, MAX_MARKS);
  const rest = showAll ? [] : milestones.slice(MAX_MARKS).map(({ name }) => name);

  return (
    <ul aria-label={t("project_milestones.title")} className="flex flex-col px-2 pt-0.5">
      {shown.map((milestone) => (
        <li key={milestone.id}>
          <CalendarMark milestone={milestone} onOpen={onOpen} />
        </li>
      ))}
      {rest.length > 0 && (
        <li>
          <button
            type="button"
            aria-expanded={isExpanded}
            title={isExpanded ? undefined : rest.join(", ")}
            className={`flex h-6 items-center rounded-md px-1.5 text-caption-md-regular text-tertiary hover:bg-layer-transparent-hover hover:text-primary ${FOCUS_RING}`}
            onClick={() => setIsExpanded(!isExpanded)}
          >
            {isExpanded ? t("show_less") : `+${rest.length}`}
            {!isExpanded && <span className="sr-only">&nbsp;{rest.join(", ")}</span>}
          </button>
        </li>
      )}
    </ul>
  );
}
