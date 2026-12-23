/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TApprovalMember } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import { OpenModulesButton } from "@/components/module-switches/open-modules-button";
import { useModuleNames } from "@/components/module-switches/use-module-names";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useApprovalSettings, useReloadApprovals } from "@/hooks/use-approvals";
// services
import { ApprovalsService } from "@/services/approvals.service";
// local imports
import { ApprovalKinds } from "./approval-kinds";
import { APPROVAL_MODULES } from "./helper";
import { ManagersTable } from "./managers-table";

const approvalsService = new ApprovalsService();

/** What needs a yes, who gives it, and who steps in while they're away. */
export const ApprovalSettingsPage = observer(function ApprovalSettingsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data: settings, error, mutate } = useApprovalSettings(workspaceSlug, isAdmin);
  const reload = useReloadApprovals();
  const { t } = useTranslation();
  const getNames = useModuleNames();

  const showError = (saveError: unknown) => {
    showErrorToast(t("approvals.not_saved"), saveError, t("client_portal.common.try_again"));
    void mutate();
  };

  const switchKind = async (kind: string, isOn: boolean) => {
    if (!settings) return;
    // The switch moves right away. The answer, or a reload after an error, has the last word
    void mutate(
      { ...settings, kinds: settings.kinds.map((row) => (row.kind === kind ? { ...row, is_on: isOn } : row)) },
      { revalidate: false }
    );
    try {
      await approvalsService.switchKind(workspaceSlug, kind, isOn);
      await reload();
    } catch (saveError) {
      showError(saveError);
    }
  };

  const pickManager = async (person: TApprovalMember, managerId: string | null) => {
    if (!settings) return;
    const withPerson = (saved: TApprovalMember) => ({
      ...settings,
      people: settings.people.map((row) => (row.member_id === saved.member_id ? saved : row)),
    });
    void mutate(withPerson({ ...person, manager_id: managerId }), { revalidate: false });
    try {
      await approvalsService.setManager(workspaceSlug, person.member_id, managerId);
      await reload();
      const manager = settings.people.find(({ user_id }) => user_id === managerId)?.name;
      setToast({
        type: "success",
        title: manager
          ? t("approvals.settings.manager_saved", { manager, name: person.name })
          : t("approvals.settings.manager_removed", { name: person.name }),
      });
    } catch (saveError) {
      showError(saveError);
    }
  };

  const renderSettings = () => {
    if (!settings) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <>
        {settings.kinds.length > 0 ? (
          <ApprovalKinds kinds={settings.kinds} onSwitch={switchKind} />
        ) : (
          <section className="flex flex-col items-start gap-3">
            <div className="flex flex-col gap-0.5">
              <h4 className="text-body-sm-semibold text-primary">{t("approvals.settings.kinds")}</h4>
              <p className="text-body-xs-regular text-tertiary">
                {t("approvals.settings.no_kinds", { modules: getNames(APPROVAL_MODULES) })}
              </p>
            </div>
            <OpenModulesButton workspaceSlug={workspaceSlug} />
          </section>
        )}
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h4 className="text-body-sm-semibold text-primary">{t("approvals.settings.people")}</h4>
            <p className="text-body-xs-regular text-tertiary">
              {t(settings.people.length > 1 ? "approvals.settings.people_description" : "approvals.settings.alone")}
            </p>
          </div>
          {settings.people.length > 1 && (
            <ManagersTable workspaceSlug={workspaceSlug} people={settings.people} onPickManager={pickManager} />
          )}
        </section>
      </>
    );
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="approvals" description={t("approvals.settings.description")}>
      {renderSettings()}
    </WorkspaceSettingsPageFrame>
  );
});
