/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { InputField } from "@makeplane/propel/components/input-field";
import { SearchOutline } from "@makeplane/propel/icons";
import { WizardChoices } from "@plane/blocks/wizard";
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TProjectTemplate } from "@plane/types";
// components
import { MemberSelect } from "@/components/dropdowns/member/member-select";
// hooks
import { useMember } from "@/hooks/store/use-member";
// local imports
import { StepGroup } from "./step-fields";

export const EMPTY_PROJECT = "empty";

/** Fewer than this are read faster than searched. */
const SEARCH_FROM = 9;

type TemplateChoicesProps = {
  templates: TProjectTemplate[];
  value: string | undefined;
  onChange: (id: string) => void;
  /** Whether an empty project is one of the answers. */
  hasEmpty?: boolean;
};

/** An empty project, or one of the templates. */
export function TemplateChoices(props: TemplateChoicesProps) {
  const { templates, value, onChange, hasEmpty = true } = props;
  // states
  const [query, setQuery] = useState("");
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const hasSearch = templates.length >= SEARCH_FROM;
  const search = query.trim().toLowerCase();
  const matches = templates.filter((template) =>
    `${template.name} ${template.description}`.toLowerCase().includes(search)
  );

  const describe = ({ counts, days }: TProjectTemplate): string =>
    [
      t("project_templates.count.work_items", { count: counts.work_items }),
      ...(days ? [t("project_templates.count.days", { count: days })] : []),
    ].join(", ");

  return (
    <div className="flex flex-col gap-4">
      {hasSearch && (
        <InputField
          type="search"
          data-wizard-focus=""
          size="lg"
          orientation="vertical"
          aria-label={t("project_templates.new.search")}
          placeholder={t("project_templates.new.search")}
          startIcon={<Icon icon={SearchOutline} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter would go to the next question without a pick
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      )}
      <WizardChoices
        options={[
          ...(hasEmpty
            ? [
                {
                  value: EMPTY_PROJECT,
                  label: t("project_templates.new.empty"),
                  description: t("project_templates.new.empty_description"),
                },
              ]
            : []),
          ...matches.map((template) => ({
            value: template.id,
            label: template.name,
            description: (
              <>
                {template.description && <span className="line-clamp-2 wrap-anywhere">{template.description}</span>}
                <span className="block">{describe(template)}</span>
              </>
            ),
          })),
        ]}
        hasLetters={!hasSearch}
        value={value}
        onChange={onChange}
      />
      <p role="status" className="text-body-sm-regular text-tertiary empty:hidden">
        {!matches.length && search ? t("project_templates.new.no_match", { query: query.trim() }) : null}
      </p>
    </div>
  );
}

type RolesFieldProps = {
  roles: TProjectTemplate["roles"];
  value: Readonly<Record<string, string | null>>;
  onChange: (value: Record<string, string | null>) => void;
};

/** Who takes each role. Guests can't have work, so they aren't offered. */
export const RolesField = observer(function RolesField(props: RolesFieldProps) {
  const { roles, value, onChange } = props;
  // store hooks
  const {
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const team = workspaceMemberIds?.filter((id) => {
    const member = getWorkspaceMemberDetails(id);
    return Number(member?.role ?? 0) >= EUserPermissions.MEMBER && member?.is_active !== false;
  });

  return (
    <StepGroup className="flex flex-col gap-4">
      {roles.map((role) => (
        <div
          key={role.id}
          role="group"
          aria-label={role.name}
          className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="text-body-sm-medium break-words text-primary sm:w-48 sm:shrink-0">{role.name}</span>
          <MemberSelect
            variant="select-md"
            className="w-full"
            memberIds={team ?? []}
            value={value[role.id]}
            onChange={(id) => onChange({ ...value, [role.id]: id || null })}
            placeholder={t("project_templates.new.nobody")}
            clearable
            clearLabel={t("project_templates.new.nobody")}
          />
        </div>
      ))}
    </StepGroup>
  );
});
