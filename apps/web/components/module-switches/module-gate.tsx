/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TModuleKey } from "@plane/types";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useModules } from "@/hooks/use-modules";
// local imports
import { useModuleNames } from "./use-module-names";

type Props = {
  workspaceSlug: string;
  module: TModuleKey;
  children: ReactNode;
};

/** Put this around the pages of a module. While it's off, they say so, also for someone with an old link. */
export const ModuleGate = observer(function ModuleGate(props: Props) {
  const { workspaceSlug, module, children } = props;
  // hooks
  const { allowPermissions } = useUserPermissions();
  const { isOn, isLoaded } = useModules(workspaceSlug);
  const { t } = useTranslation();
  const getNames = useModuleNames();

  if (!isLoaded)
    return (
      <div className="size-full px-page-x py-6">
        <PortalListLoader />
      </div>
    );
  if (isOn(module)) return children;

  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const title = t("module_switches.off.title", { module: getNames([module]) });
  return (
    <>
      <PageHead title={title} />
      <div className="size-full px-page-x">
        <EmptyStateDetailed
          align="center"
          assetKey="module"
          title={title}
          description={t(isAdmin ? "module_switches.off.admin" : "module_switches.off.member")}
          customButton={
            isAdmin && (
              <AnchorButton
                variant="primary"
                size="lg"
                label={t("module_switches.off.action")}
                render={<Link href={`/${workspaceSlug}/settings/modules/`} />}
              />
            )
          }
        />
      </div>
    </>
  );
});
