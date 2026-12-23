/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { MenuItem } from "@makeplane/propel/components/menu";
import { CopyOutline, TemplatesOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// local imports
import { copyProjectWizard, saveTemplateWizard } from "./openers";

/** For the menu of a project. Only its admins may do this. */
export function ProjectCopyMenuItems(props: { projectId: string }) {
  const { projectId } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <>
      <MenuItem
        icon={<Icon icon={TemplatesOutline} />}
        label={t("project_templates.save.action")}
        onClick={() => saveTemplateWizard.open({ projectId })}
      />
      <MenuItem
        icon={<Icon icon={CopyOutline} />}
        label={t("project_templates.copy.action")}
        onClick={() => copyProjectWizard.open({ projectId })}
      />
    </>
  );
}
