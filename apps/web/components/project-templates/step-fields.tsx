/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { observer } from "mobx-react";
import type { ReactNode } from "react";
// plane imports
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardStep, WizardChoices, WizardInput } from "@plane/blocks/wizard";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { parseDay, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
import { useClients } from "@/hooks/use-clients";

/** The answer for a project that has no client yet. */
export const NO_CLIENT = "none";

const MAX_NAME_LENGTH = 255;

// One character project names can't have, the same ones the server refuses. Matches "&" in "Oak & Co" and "-" in
// "Re-design"; finds nothing in "Oak website 2".
// https://regex101.com/?flavor=javascript&regex=%5B%26%2B%2C%3A%3B%24%5E%7D%7B*%3D%3F%40%23%7C%27%3C%3E.()%25!-%5D&flags=g&testString=Oak%20%26%20Co%0ARe-design%0AOak%20website%202
const FORBIDDEN_CHARACTERS = /[&+,:;$^}{*=?@#|'<>.()%!-]/g;

/** Names the fields of a question that has more than one, or that isn't a wizard field itself. */
export function StepGroup(props: { className?: string; children: ReactNode }) {
  const { className, children } = props;
  const { titleId, descriptionId, errorId } = useWizardStep();

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={[descriptionId, errorId].filter(Boolean).join(" ") || undefined}
      className={className}
    >
      {children}
    </div>
  );
}

/** What's wrong with a new project's name, if anything. The server has the final word. */
export const useProjectNameCheck = (): ((name: string) => string | undefined) => {
  // store hooks
  const { projectMap } = useProject();
  // plane hooks
  const { t } = useTranslation();

  return useCallback(
    (value) => {
      const name = value.trim();
      if (!name) return t("project_templates.new.name_required");
      const forbidden = new Set(name.match(FORBIDDEN_CHARACTERS));
      if (forbidden.size)
        return t("project_templates.new.name_characters", { characters: Array.from(forbidden).join(" ") });
      if (Object.values(projectMap).some((project) => project.name === name))
        return t("project_templates.new.name_taken", { name });
      return undefined;
    },
    [projectMap, t]
  );
};

export function ProjectNameField(props: { value: string; onChange: (value: string) => void }) {
  const { value, onChange } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <WizardInput
      name="name"
      maxLength={MAX_NAME_LENGTH}
      placeholder={t("project_templates.new.name_placeholder")}
      value={value}
      onChange={onChange}
    />
  );
}

/**
 * The question who a project is for. Only workspace admins can link a client, and without clients there's nothing to
 * ask, so it answers with a list of one step or none.
 */
export const useClientSteps = (
  workspaceSlug: string,
  clientId: string,
  onChange: (id: string) => void,
  description?: string
): TWizardStep[] => {
  // store hooks
  const { allowPermissions } = useUserPermissions();
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();
  const canLink = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);

  if (!canLink || !clients?.length) return [];
  return [
    {
      id: "client_id",
      title: t("project_templates.new.client_question"),
      description,
      content: (
        <WizardChoices
          options={[
            { value: NO_CLIENT, label: t("project_templates.new.no_client") },
            ...clients.map((client) => ({
              value: client.id,
              label: client.name,
              description: client.shares_new_work ? t("project_templates.new.client_sees") : undefined,
            })),
          ]}
          value={clientId}
          onChange={onChange}
        />
      ),
    },
  ];
};

type StartDateFieldProps = {
  value: string;
  onChange: (day: string) => void;
  /** What follows from the day, read out when it changes. */
  hint?: string;
  /** Leave it out where the template already decided. */
  movesWeekends?: boolean;
  onMovesWeekendsChange?: (value: boolean) => void;
};

export const StartDateField = observer(function StartDateField(props: StartDateFieldProps) {
  const { value, onChange, hint, movesWeekends, onMovesWeekendsChange } = props;
  // store hooks
  const { data: userProfile } = useUserProfile();
  // plane hooks
  const { t } = useTranslation();

  return (
    <StepGroup className="flex flex-col items-start gap-4">
      <DateSelect
        variant="select-md"
        className="w-full max-w-80"
        value={parseDay(value)}
        onChange={(day) => day && onChange(toPayloadDate(day))}
        weekStartsOn={userProfile?.start_of_the_week}
        icon={<CalendarOutline />}
      />
      {hint !== undefined && (
        <p role="status" className="text-body-sm-regular text-secondary">
          {hint}
        </p>
      )}
      {onMovesWeekendsChange && (
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("project_templates.save.moves_weekends")}
          checked={movesWeekends}
          onCheckedChange={onMovesWeekendsChange}
        />
      )}
    </StepGroup>
  );
});
