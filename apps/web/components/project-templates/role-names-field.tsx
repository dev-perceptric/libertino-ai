/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TProjectPerson } from "@plane/types";
// local imports
import { StepGroup } from "./step-fields";

const MAX_ROLE_LENGTH = 80;

type Props = {
  people: readonly TProjectPerson[];
  /** Role names by person. Who isn't in here keeps the suggestion. */
  value: Readonly<Record<string, string>>;
  onChange: (value: Record<string, string>) => void;
};

/** The role each person's work goes to. */
export function RoleNamesField(props: Props) {
  const { people, value, onChange } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <StepGroup className="flex flex-col gap-4">
      {people.map((person) => (
        <div key={person.id} className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
          <span className="flex min-w-0 flex-col sm:w-48 sm:shrink-0">
            <span className="text-body-sm-medium break-words text-primary">{person.name}</span>
            <span className="text-caption-md-regular text-tertiary">
              {t("project_templates.count.work_items", { count: person.work_items })}
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <InputField
              size="lg"
              orientation="vertical"
              autoComplete="off"
              aria-label={t("project_templates.save.role_of", { name: person.name })}
              placeholder={t("project_templates.save.role_placeholder")}
              maxLength={MAX_ROLE_LENGTH}
              value={value[person.id] ?? person.role}
              onChange={(e) => onChange({ ...value, [person.id]: e.target.value })}
            />
          </div>
        </div>
      ))}
    </StepGroup>
  );
}
