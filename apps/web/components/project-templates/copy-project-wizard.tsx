/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { Wizard, WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TProjectPartKey } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useProjectBuild } from "@/hooks/use-project-templates";
// services
import type { TTemplateError } from "@/services/project-templates.service";
import { ProjectTemplatesService } from "@/services/project-templates.service";
// local imports
import { BuildProgress } from "./build-progress";
import { useLoadingStep } from "./loading-step";
import { getPickedParts, PartsField } from "./parts-field";
import { NO_CLIENT, ProjectNameField, StartDateField, useClientSteps, useProjectNameCheck } from "./step-fields";

const templatesService = new ProjectTemplatesService();

const KEEP = "keep";
const DROP = "drop";

type Props = {
  workspaceSlug: string;
  projectId: string;
  isOpen: boolean;
  onClose: () => void;
};

/** Copies a project, step by step, and shows how far it is. */
export const CopyProjectWizard = observer(function CopyProjectWizard(props: Props) {
  const { workspaceSlug, projectId, isOpen, onClose } = props;
  // states
  const [newName, setNewName] = useState<string | undefined>();
  const [clientId, setClientId] = useState(NO_CLIENT);
  const [left, setLeft] = useState<ReadonlySet<TProjectPartKey>>(new Set());
  const [startDate, setStartDate] = useState(today);
  const [movesWeekends, setMovesWeekends] = useState(true);
  const [people, setPeople] = useState(KEEP);
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const checkName = useProjectNameCheck();
  const { progress, run, openProject } = useProjectBuild(workspaceSlug, isOpen);
  const clientSteps = useClientSteps(workspaceSlug, clientId, setClientId, t("project_templates.copy.client_warning"));
  // Asks only while it's open. A closed wizard that failed would keep the next one from asking again.
  const {
    data: project,
    error,
    isValidating,
    mutate,
  } = useSWR(
    isOpen ? `COPY_PROJECT_${projectId}` : null,
    () => templatesService.describeCopy(workspaceSlug, projectId),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      keepPreviousData: true,
    }
  );
  const loadingStep = useLoadingStep(
    t("project_templates.new.name_question"),
    project || isValidating ? undefined : (error as TTemplateError | undefined),
    () => void mutate()
  );
  // derived values
  const name = newName ?? (project ? t("project_templates.copy.default_name", { name: project.name }) : "");
  const parts = getPickedParts(project?.parts ?? [], left);

  const steps: TWizardStep[] = !project
    ? [loadingStep]
    : [
        {
          id: "name",
          title: t("project_templates.new.name_question"),
          shortcut: "enter",
          validate: () => checkName(name),
          content: <ProjectNameField value={name} onChange={setNewName} />,
        },
        ...clientSteps,
        {
          id: "parts",
          title: t("project_templates.copy.parts_question"),
          description: t("project_templates.save.parts_description"),
          validate: () => (parts.length ? undefined : t("project_templates.save.parts_required")),
          content: <PartsField parts={project.parts} left={left} onChange={setLeft} />,
        },
        {
          id: "start_date",
          title: t("project_templates.copy.start_question"),
          description: t("project_templates.copy.start_description", { date: formatDate(project.start_date) }),
          content: (
            <StartDateField
              value={startDate}
              onChange={setStartDate}
              movesWeekends={movesWeekends}
              onMovesWeekendsChange={setMovesWeekends}
            />
          ),
        },
        {
          id: "keep_people",
          title: t("project_templates.copy.people_question"),
          content: (
            <WizardChoices
              options={[
                {
                  value: KEEP,
                  label: t("project_templates.copy.keep_people"),
                  description: t("project_templates.copy.keep_people_description"),
                },
                {
                  value: DROP,
                  label: t("project_templates.copy.drop_people"),
                  description: t("project_templates.copy.drop_people_description"),
                },
              ]}
              value={people}
              onChange={setPeople}
            />
          ),
        },
      ];

  const handleSubmit = async () =>
    run({
      name: name.trim(),
      start: () =>
        templatesService.copy(workspaceSlug, projectId, {
          name: name.trim(),
          start_date: startDate,
          client_id: clientId === NO_CLIENT ? null : clientId,
          parts,
          keep_people: people === KEEP,
          moves_weekends: movesWeekends,
        }),
    });

  return (
    <Wizard
      isOpen={isOpen}
      title={t("project_templates.copy.action")}
      steps={steps}
      submitLabel={t("project_templates.copy.submit")}
      onSubmit={handleSubmit}
      onClose={onClose}
      hasChanges={newName !== undefined || left.size > 0 || clientId !== NO_CLIENT}
      wait={progress && <BuildProgress {...progress} />}
      done={{
        title: t("project_templates.build.ready", { name: name.trim() }),
        primaryAction: {
          label: t("project_templates.build.open"),
          onClick: () => {
            onClose();
            openProject();
          },
        },
        secondaryAction: { label: t("close"), onClick: onClose },
      }}
    />
  );
});
