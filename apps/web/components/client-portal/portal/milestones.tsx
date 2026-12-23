/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TPortalMilestones } from "@plane/types";
// components
import { LoadErrorRow } from "@/components/common/load-error-row";
import { MilestoneTrack } from "@/components/milestones/milestone-track";
import type { TMilestoneTone } from "@/components/milestones/helper";
// local imports
import { usePortal, usePortalMilestones } from "./context";

/** Clients read what's done, what's next and when. A date that has passed is the team's to explain. */
const getTone = ({ is_done, is_next }: TPortalMilestones["milestones"][number]): TMilestoneTone => {
  if (is_done) return "done";
  return is_next ? "next" : "planned";
};

/** The milestones of each project. The page waits for them, so nothing moves once people read. */
export function PortalMilestonesSection() {
  // hooks
  const { portal } = usePortal();
  const { data: projects, error, mutate } = usePortalMilestones();
  const { t } = useTranslation();

  if (!projects?.length && !error) return null;

  const getProjectName = (project: TPortalMilestones) =>
    portal.companies.length > 1 ? `${project.project_name} · ${project.company_name}` : project.project_name;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex min-h-7 items-center text-body-sm-semibold text-tertiary">{t("project_milestones.title")}</h2>
      {projects ? (
        <ul className="flex flex-col gap-3">
          {projects.map((project) => (
            <li
              key={project.milestones[0]?.id}
              className="flex flex-col gap-3 rounded-lg border border-subtle px-4 py-3.5"
            >
              <h3 className="text-body-sm-medium break-words text-primary">{getProjectName(project)}</h3>
              <MilestoneTrack
                label={project.project_name}
                points={project.milestones.map((milestone) => ({ ...milestone, tone: getTone(milestone) }))}
              />
            </li>
          ))}
        </ul>
      ) : (
        <LoadErrorRow title={t("project_milestones.load_error")} onRetry={() => void mutate()} />
      )}
    </section>
  );
}
