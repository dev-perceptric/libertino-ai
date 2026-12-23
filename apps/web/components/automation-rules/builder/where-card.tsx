/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// local imports
import { describeMissing } from "../notes";
import { ThingPicker } from "../pickers";
import { useRuleThings } from "../rule-things";
import { useMissing, useRuleEditor } from "./editor-context";
import { PartCard } from "./part-card";

const EVERYWHERE = "everywhere";
const SOME = "some";

/** Where the rule works. Project admins can only pick one project they run. */
export const WhereCard = observer(function WhereCard() {
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug, getThings } = useRuleThings();
  const { content, change } = useRuleEditor();
  const { allowPermissions } = useUserPermissions();
  const [missing] = useMissing("where");
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const runsProject = ({ id }: { id: string }) =>
    isAdmin || allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.PROJECT, workspaceSlug, id);
  const error = missing && describeMissing(t, missing);
  const setProjects = (project_ids: string[]) => change({ ...content, is_everywhere: false, project_ids }, false);

  return (
    <PartCard part="where" title={t("automation_rules.where.title")}>
      {isAdmin && (
        <RadioGroupField
          size="lg"
          density="comfortable"
          name="where"
          label={t("automation_rules.where.label")}
          value={content.is_everywhere ? EVERYWHERE : SOME}
          onValueChange={(value) => change({ ...content, is_everywhere: value === EVERYWHERE, project_ids: [] }, false)}
        >
          <RadioGroupFieldOption
            value={EVERYWHERE}
            label={t("automation_rules.where.everywhere")}
            description={t("automation_rules.where.everywhere_description")}
          />
          <RadioGroupFieldOption value={SOME} label={t("automation_rules.where.some")} />
        </RadioGroupField>
      )}
      {!content.is_everywhere && (
        <ThingPicker
          isSingle={!isAdmin}
          label={t(`automation_rules.where.${isAdmin ? "projects" : "project"}`)}
          placeholder={t(`automation_rules.where.${isAdmin ? "pick_projects" : "pick_project"}`)}
          things={getThings("project").filter(runsProject)}
          value={content.project_ids}
          onChange={setProjects}
          error={error}
        />
      )}
    </PartCard>
  );
});
