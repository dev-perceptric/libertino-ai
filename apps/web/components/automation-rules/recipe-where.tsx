/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { WizardChoices } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TRuleWhere } from "@plane/types";
// local imports
import { ThingPicker } from "./pickers";
import { useRuleThings } from "./rule-things";
import { usePlaces } from "./use-places";

export const EVERYWHERE = "everywhere";
const ONE_PROJECT = "one";
/** Between a few projects someone picks at a glance. With more of them, they search. */
const MAX_SHOWN_PROJECTS = 8;

/** What someone picked, as a rule says it. */
export const getPlace = (value: string): TRuleWhere => {
  const isEverywhere = value === EVERYWHERE;
  return { is_everywhere: isEverywhere, project_ids: isEverywhere || !value ? [] : [value] };
};

type Props = {
  /** A project, everywhere, or empty while nothing is picked */
  value: string;
  onChange: (value: string) => void;
};

/** Where a ready-made rule works: everywhere for admins, or in one project. */
export const RecipeWhere = observer(function RecipeWhere({ value, onChange }: Props) {
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug, getThings } = useRuleThings();
  const { isAdmin, getOwn } = usePlaces(workspaceSlug);
  // derived values
  const projects = getOwn(getThings("project"));
  const hasMany = projects.length > MAX_SHOWN_PROJECTS;
  const isSearching = hasMany && value !== EVERYWHERE;
  const everywhere = {
    value: EVERYWHERE,
    label: t("automation_rules.where.everywhere"),
    description: t("automation_rules.where.everywhere_description"),
  };
  const inProjects = hasMany
    ? [{ value: ONE_PROJECT, label: t("automation_rules.recipe.one_project") }]
    : projects.map(({ id, name }) => ({ value: id, label: name }));

  return (
    <div className="flex flex-col gap-4">
      {(isAdmin || !hasMany) && (
        <WizardChoices
          options={isAdmin ? [everywhere, ...inProjects] : inProjects}
          value={isSearching ? ONE_PROJECT : value}
          onChange={(picked) => onChange(picked === ONE_PROJECT ? "" : picked)}
        />
      )}
      {isSearching && (
        <ThingPicker
          isSingle
          label={t("automation_rules.where.project")}
          placeholder={t("automation_rules.where.pick_project")}
          things={projects}
          value={value ? [value] : []}
          onChange={([id]) => onChange(id ?? "")}
        />
      )}
    </div>
  );
});
