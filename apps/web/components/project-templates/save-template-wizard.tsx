/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import type { TWizardStep } from "@plane/blocks/wizard";
import { Wizard, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TProjectPartKey, TProjectPerson, TProjectTemplateKind } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useClients } from "@/hooks/use-clients";
import { useProjectTemplates, useReloadProjectTemplates } from "@/hooks/use-project-templates";
// services
import type { TTemplateError } from "@/services/project-templates.service";
import { ProjectTemplatesService } from "@/services/project-templates.service";
// local imports
import { useLoadingStep } from "./loading-step";
import { getPickedParts, PartsField } from "./parts-field";
import { RoleNamesField } from "./role-names-field";
import { StartDateField } from "./step-fields";

const templatesService = new ProjectTemplatesService();

const NEW_TEMPLATE = "new";
const MAX_NAME_LENGTH = 255;

/** People without a job title are "Person 1" and so on, so nobody's work gets lost by pressing Continue. */
const nameEveryRole = (people: readonly TProjectPerson[], getName: (number: number) => string): TProjectPerson[] => {
  const nameless = people.filter(({ role }) => !role);
  return people.map((person) => (person.role ? person : { ...person, role: getName(nameless.indexOf(person) + 1) }));
};

type Props = {
  workspaceSlug: string;
  projectId: string;
  isOpen: boolean;
  onClose: () => void;
};

/** Turns a project into a template, step by step. Everything is filled in, so it can be a few times Enter. */
export const SaveTemplateWizard = observer(function SaveTemplateWizard(props: Props) {
  const { workspaceSlug, projectId, isOpen, onClose } = props;
  // states: what isn't answered yet follows the project, or the template that gets replaced
  const [name, setName] = useState<string | undefined>();
  const [templateId, setTemplateId] = useState(NEW_TEMPLATE);
  const [kind, setKind] = useState<TProjectTemplateKind | undefined>();
  const [left, setLeft] = useState<ReadonlySet<TProjectPartKey>>(new Set());
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [startDate, setStartDate] = useState<string | undefined>();
  const [movesWeekends, setMovesWeekends] = useState<boolean | undefined>();
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { data: clients } = useClients(workspaceSlug);
  const { data: templates } = useProjectTemplates(workspaceSlug, false, isOpen);
  const reloadTemplates = useReloadProjectTemplates();
  // Asks only while it's open. A closed wizard that failed would keep the next one from asking again.
  const {
    data: project,
    error,
    isValidating,
    mutate,
  } = useSWR(
    isOpen ? `SAVE_AS_TEMPLATE_${projectId}` : null,
    () => templatesService.describe(workspaceSlug, projectId),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      keepPreviousData: true,
    }
  );
  const loadingStep = useLoadingStep(
    t("project_templates.save.name_question"),
    project || isValidating ? undefined : (error as TTemplateError | undefined),
    () => void mutate()
  );
  // derived values
  const mine = new Set(project?.templates.map((row) => row.id));
  // Only what we know in full can be replaced, because its description and kind stay
  const replaceable = templates?.filter((row) => mine.has(row.id)) ?? [];
  const replaced = replaceable.find((row) => row.id === templateId);
  const hasClient = clients?.some((client) => client.project_ids.includes(projectId));
  const parts = getPickedParts(project?.parts ?? [], left);
  const people = nameEveryRole(project?.people ?? [], (number) => t("project_templates.save.person", { number }));
  const answers = {
    name: name ?? replaced?.name ?? project?.name ?? "",
    kind: kind ?? replaced?.kind ?? (hasClient ? "client" : "internal"),
    startDate: startDate ?? project?.start_date ?? "",
    movesWeekends: movesWeekends ?? replaced?.moves_weekends ?? true,
  };

  const steps: TWizardStep[] = !project
    ? [loadingStep]
    : [
        {
          id: "name",
          title: t("project_templates.save.name_question"),
          shortcut: "enter",
          validate: () => (answers.name.trim() ? undefined : t("project_templates.save.name_required")),
          content: (
            <div className="flex flex-col gap-6">
              <WizardInput name="name" maxLength={MAX_NAME_LENGTH} value={answers.name} onChange={setName} />
              {replaceable.length > 0 && (
                <SelectField
                  size="lg"
                  width="auto"
                  label={t("project_templates.save.as")}
                  hint={replaced && t("project_templates.save.replace_description", { name: replaced.name })}
                  options={[
                    { value: NEW_TEMPLATE, label: t("project_templates.save.as_new") },
                    ...replaceable.map((row) => ({
                      value: row.id,
                      label: t("project_templates.save.as_replacement", { name: row.name }),
                    })),
                  ]}
                  value={templateId}
                  onValueChange={(value) => value && setTemplateId(value)}
                />
              )}
            </div>
          ),
        },
        {
          id: "kind",
          title: t("project_templates.save.kind_question"),
          content: (
            <WizardChoices
              options={[
                {
                  value: "client",
                  label: t("project_templates.kind.client"),
                  description: t("project_templates.save.kind_client_description"),
                },
                {
                  value: "internal",
                  label: t("project_templates.kind.internal"),
                  description: t("project_templates.save.kind_internal_description"),
                },
              ]}
              value={answers.kind}
              onChange={(value) => setKind(value === "client" ? "client" : "internal")}
            />
          ),
        },
        {
          id: "parts",
          title: t("project_templates.save.parts_question"),
          description: t("project_templates.save.parts_description"),
          validate: () => (parts.length ? undefined : t("project_templates.save.parts_required")),
          content: <PartsField parts={project.parts} left={left} onChange={setLeft} />,
        },
        ...(people.length && parts.includes("work_items")
          ? [
              {
                id: "roles",
                title: t("project_templates.save.roles_question"),
                description: t("project_templates.save.roles_description"),
                content: <RoleNamesField people={people} value={roles} onChange={setRoles} />,
              },
            ]
          : []),
        {
          id: "start_date",
          title: t("project_templates.save.start_question"),
          description: t("project_templates.save.start_description"),
          content: (
            <StartDateField
              value={answers.startDate}
              onChange={setStartDate}
              movesWeekends={answers.movesWeekends}
              onMovesWeekendsChange={setMovesWeekends}
            />
          ),
        },
      ];

  const handleSubmit = async () => {
    try {
      const names = people.map(({ id, role }): [string, string] => [id, (roles[id] ?? role).trim()]);
      await templatesService.save(workspaceSlug, projectId, {
        name: answers.name.trim(),
        description: replaced?.description ?? "",
        kind: answers.kind,
        parts,
        roles: Object.fromEntries(names.filter(([, role]) => role)),
        start_date: answers.startDate,
        moves_weekends: answers.movesWeekends,
        ...(replaced ? { template_id: replaced.id } : {}),
      });
      void reloadTemplates();
      return undefined;
    } catch (saveError) {
      const { error: message, field } = saveError as TTemplateError;
      return { message: message ?? t("project_templates.save.failed"), stepId: field };
    }
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("project_templates.save.action")}
      steps={steps}
      submitLabel={t("project_templates.save.submit")}
      onSubmit={handleSubmit}
      onClose={onClose}
      hasChanges={name !== undefined || left.size > 0 || Object.keys(roles).length > 0}
      done={{
        title: t("project_templates.save.done"),
        description: t("project_templates.save.done_description"),
        primaryAction: {
          label: t("project_templates.save.see_templates"),
          onClick: () => {
            onClose();
            router.push(`/${workspaceSlug}/settings/project-templates/`);
          },
        },
        secondaryAction: { label: t("close"), onClick: onClose },
      }}
    />
  );
});
