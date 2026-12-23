/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
import type { TNotificationSwitch } from "@plane/types";
import { EUserWorkspaceRoles } from "@plane/types";
// components
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useNotificationSwitches } from "@/hooks/use-notification-switches";
// services
import { NotificationSwitchesService } from "@/services/notification-switches.service";

const notificationSwitchesService = new NotificationSwitchesService();

/** What the messages of a module are about, for modules that say so. */
const ABOUT: Readonly<Record<string, string>> = {
  workspace: "module_switches.notifications.working_hours_about",
  time: "time_weeks.settings.notifications_about",
};

/** Which messages a workspace may send about its records, in the app and by email. Guests get none. */
export const NotificationSwitchesForm = observer(function NotificationSwitchesForm() {
  // store hooks
  const { workspaces, currentWorkspace } = useWorkspace();
  // derived values
  const options = Object.values(workspaces ?? {}).filter((workspace) => workspace.role > EUserWorkspaceRoles.GUEST);
  // states
  const [pickedSlug, setPickedSlug] = useState<string | undefined>();
  const workspace =
    options.find(({ slug }) => slug === pickedSlug) ??
    options.find(({ slug }) => slug === currentWorkspace?.slug) ??
    options[0];
  // hooks
  const { data: switches, error, mutate } = useNotificationSwitches(workspace?.slug);
  const { t } = useTranslation();

  if (!workspace) return null;
  if (switches?.length === 0 && options.length === 1) return null;

  const save = async (row: TNotificationSwitch, change: Partial<TNotificationSwitch>) => {
    void mutate(
      switches?.map((other) => (other.module === row.module ? { ...other, ...change } : other)),
      { revalidate: false }
    );
    try {
      const saved = await notificationSwitchesService.set(workspace.slug, { module: row.module, ...change });
      await mutate(saved, { revalidate: false });
    } catch (saveError) {
      showErrorToast(t("module_switches.failed"), saveError, t("client_portal.common.try_again"));
      void mutate();
    }
  };

  const renderRow = (row: TNotificationSwitch) => {
    const isWorkspace = row.module === "workspace";
    const name = t(isWorkspace ? "module_switches.notifications.working_hours" : `module_switches.names.${row.module}`);
    return (
      <div
        key={row.module}
        role="group"
        aria-label={name}
        className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between md:gap-8"
      >
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-body-sm-medium text-primary">{name}</h4>
          <p className="text-body-xs-regular text-tertiary">
            {t(ABOUT[row.module] ?? "module_switches.notifications.module_about")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-x-6 gap-y-3">
          <SwitchField
            size="md"
            switchSize="sm"
            label={t("module_switches.notifications.in_app")}
            checked={row.in_app}
            onCheckedChange={(checked) => void save(row, { in_app: checked })}
          />
          <SwitchField
            size="md"
            switchSize="sm"
            label={t("module_switches.notifications.email")}
            checked={row.email}
            onCheckedChange={(checked) => void save(row, { email: checked })}
          />
        </div>
      </div>
    );
  };

  return (
    <section className="mt-8 flex flex-col gap-2 border-t border-subtle pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-h6-medium break-words text-primary">
          {t("module_switches.notifications.title", { workspace: workspace.name })}
        </h3>
        {options.length > 1 && (
          <SelectField
            width="fit"
            size="md"
            aria-label={t("module_switches.notifications.workspace")}
            options={options.map(({ slug, name }) => ({ value: slug, label: name }))}
            value={workspace.slug}
            onValueChange={(slug) => setPickedSlug(slug ?? undefined)}
          />
        )}
      </div>
      {!switches && error && <PortalLoadError onRetry={() => void mutate()} />}
      {switches && <div className="flex flex-col divide-y divide-subtle">{switches.map(renderRow)}</div>}
    </section>
  );
});
