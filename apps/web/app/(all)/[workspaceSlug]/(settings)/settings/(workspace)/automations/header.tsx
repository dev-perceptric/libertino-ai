/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { WORKSPACE_SETTINGS } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
// components
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { SettingsPageHeader } from "@/components/settings/page-header";
import { WORKSPACE_SETTINGS_ICONS } from "@/components/settings/workspace/sidebar/item-icon";

type Props = {
  /** Set on the page of one rule, so its list is one click away */
  listHref?: string;
  ruleName?: string;
};

export const AutomationsWorkspaceSettingsHeader = observer(function AutomationsWorkspaceSettingsHeader(props: Props) {
  const { listHref, ruleName } = props;
  // translation
  const { t } = useTranslation();
  // derived values
  const settingsDetails = WORKSPACE_SETTINGS.automations;
  const Icon = WORKSPACE_SETTINGS_ICONS.automations;

  return (
    <SettingsPageHeader
      leftItem={
        <div className="flex items-center gap-2">
          <Breadcrumbs>
            <Breadcrumbs.Item
              component={
                <BreadcrumbLink
                  href={listHref}
                  label={t(settingsDetails.i18n_label)}
                  icon={<Icon className="size-4 text-tertiary" />}
                />
              }
            />
            {listHref && <Breadcrumbs.Item component={<BreadcrumbLink label={ruleName ?? "…"} isLast />} />}
          </Breadcrumbs>
        </div>
      }
    />
  );
});
