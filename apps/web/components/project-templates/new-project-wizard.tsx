/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TProjectTemplate } from "@plane/types";
import { addDaysToDate } from "@plane/utils";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { useDates } from "@/components/project-overview/helper";
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useProjectBuild } from "@/hooks/use-project-templates";
// services
import { ProjectTemplatesService } from "@/services/project-templates.service";
// local imports
import { BuildProgress } from "./build-progress";
import { NO_CLIENT, ProjectNameField, StartDateField, useClientSteps, useProjectNameCheck } from "./step-fields";
import { EMPTY_PROJECT, RolesField, TemplateChoices } from "./template-steps";

const templatesService = new ProjectTemplatesService();

const SATURDAY = 6;
const SUNDAY = 0;

type Props = {
  workspaceSlug: string;
  isOpen: boolean;
  onClose: () => void;
  setToFavorite?: boolean;
  /** The templates to pick from. Not there yet while they load. */
  templates?: TProjectTemplate[];
  /** Already picked, so there's nothing to choose first. */
  template?: TProjectTemplate;
  onPickEmpty?: () => void;
};

/** The day the last work is due. Weekends become Monday where the template says so, the way the server does it. */
const getLastDay = (template: TProjectTemplate, startDate: string): string | undefined => {
  const day = template.days ? addDaysToDate(parseDay(startDate), template.days - 1) : null;
  if (!day) return undefined;
  const wait = template.moves_weekends ? ({ [SATURDAY]: 2, [SUNDAY]: 1 }[day.getDay()] ?? 0) : 0;
  return toPayloadDate(addDaysToDate(day, wait) ?? day);
};

const NewProjectSteps = observer(function NewProjectSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, isOpen, onClose, setToFavorite, templates, onPickEmpty, onRestart } = props;
  // states
  const [templateId, setTemplateId] = useState<string | undefined>();
  const [name, setName] = useState("");
  const [clientId, setClientId] = useState(NO_CLIENT);
  const [startDate, setStartDate] = useState(today);
  const [roles, setRoles] = useState<Record<string, string | null>>({});
  // store hooks
  const { addProjectToFavorites } = useProject();
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const checkName = useProjectNameCheck();
  const { progress, run, openProject } = useProjectBuild(workspaceSlug, isOpen);
  const clientSteps = useClientSteps(workspaceSlug, clientId, setClientId);
  // derived values
  const template = props.template ?? templates?.find((row) => row.id === templateId);
  const lastDay = useMemo(() => template && getLastDay(template, startDate), [template, startDate]);
  const asksForClient = template?.kind === "client" && Boolean(clientSteps.length);

  const kindStep: TWizardStep = {
    // A new question once they're there, so the keyboard starts in the list
    id: templates ? "template" : "loading",
    title: t("project_templates.new.kind_question"),
    isBusy: !templates,
    validate: () => (templateId ? undefined : t("project_templates.new.pick_one")),
    content: templates ? (
      <TemplateChoices
        templates={templates}
        value={templateId}
        onChange={(id) => {
          setTemplateId(id);
          // Every template has its own roles
          setRoles({});
          if (id === EMPTY_PROJECT) onPickEmpty?.();
        }}
      />
    ) : (
      <PortalListLoader />
    ),
  };

  const templateSteps: TWizardStep[] = [
    {
      id: "name",
      title: t("project_templates.new.name_question"),
      shortcut: "enter",
      validate: () => checkName(name),
      content: <ProjectNameField value={name} onChange={setName} />,
    },
    ...(asksForClient ? clientSteps : []),
    {
      id: "start_date",
      title: t("project_templates.new.start_question"),
      content: (
        <StartDateField
          value={startDate}
          onChange={setStartDate}
          hint={lastDay && t("project_templates.new.last_due", { date: formatDate(lastDay) })}
        />
      ),
    },
    ...(template?.roles.length
      ? [
          {
            id: "roles",
            title: t("project_templates.new.roles_question"),
            description: t("project_templates.new.roles_description"),
            content: <RolesField roles={template.roles} value={roles} onChange={setRoles} />,
          },
        ]
      : []),
  ];

  const handleSubmit = async () => {
    if (!template) return { message: t("project_templates.new.pick_one"), stepId: "template" };
    return run({
      name: name.trim(),
      start: () =>
        templatesService.use(workspaceSlug, template.id, {
          name: name.trim(),
          start_date: startDate,
          client_id: asksForClient && clientId !== NO_CLIENT ? clientId : null,
          roles,
        }),
      onBuilt: (projectId) => {
        if (setToFavorite) void addProjectToFavorites(workspaceSlug, projectId);
      },
    });
  };

  return (
    <Wizard
      isOpen={isOpen}
      // Says what's picked, for whoever picked the wrong one
      title={[t("project_templates.new.title"), template?.name].filter(Boolean).join(" · ")}
      // Until something's picked the number of questions is a guess, and an empty project has its own form
      steps={[...(props.template ? [] : [kindStep]), ...(templateId === EMPTY_PROJECT ? [] : templateSteps)]}
      submitLabel={t(templateId === EMPTY_PROJECT ? "wizard.continue" : "project_templates.new.submit")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={Boolean(name.trim())}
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

/** Asks what kind of project it is, sets it up from a template and shows how far it is. */
export function NewProjectWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <NewProjectSteps key={run} {...props} onRestart={restart} />;
}
