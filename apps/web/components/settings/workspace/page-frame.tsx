/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { WORKSPACE_SETTINGS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TWorkspaceSettingsTabs } from "@plane/types";
// components
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { PageHead } from "@/components/core/page-title";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsHeading } from "@/components/settings/heading";
import { SettingsPageHeader } from "@/components/settings/page-header";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
// local imports
import { WORKSPACE_SETTINGS_ICONS } from "./sidebar/item-icon";

type Props = {
  settingsKey: TWorkspaceSettingsTabs;
  description: string;
  /** Next to the title, such as a button. */
  control?: ReactNode;
  children: ReactNode;
};

/** The header, browser title and heading around a page of the workspace settings. */
export const WorkspaceSettingsPageFrame = observer(function WorkspaceSettingsPageFrame(props: Props) {
  const { settingsKey, description, control, children } = props;
  // hooks
  const { currentWorkspace } = useWorkspace();
  const { t } = useTranslation();
  // derived values
  const title = t(WORKSPACE_SETTINGS[settingsKey].i18n_label);
  const Icon = WORKSPACE_SETTINGS_ICONS[settingsKey];

  return (
    <SettingsContentWrapper
      header={
        <SettingsPageHeader
          leftItem={
            <Breadcrumbs>
              <Breadcrumbs.Item
                component={<BreadcrumbLink label={title} icon={<Icon className="size-4 text-tertiary" />} />}
              />
            </Breadcrumbs>
          }
        />
      }
    >
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${title}` : undefined} />
      <div className="flex w-full flex-col gap-6">
        <SettingsHeading title={title} description={description} control={control} />
        {children}
      </div>
    </SettingsContentWrapper>
  );
});
