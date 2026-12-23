/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Switch } from "@makeplane/propel/components/switch";
import { useTranslation } from "@plane/i18n";
import { setToast } from "@plane/blocks/toast";
import type { TModule } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import { SettingsControlItem } from "@/components/settings/control-item";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
// hooks
import { useModules } from "@/hooks/use-modules";
// services
import { ModuleSwitchesService } from "@/services/module-switches.service";
// local imports
import { TurnOffDialog } from "./turn-off-dialog";
import { useModuleNames } from "./use-module-names";

const moduleSwitchesService = new ModuleSwitchesService();

/** Turn parts of the app on and off for the whole workspace. */
export function ModulesPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [turningOff, setTurningOff] = useState<TModule | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { modules, setModules, error, mutate } = useModules(workspaceSlug);
  const { t } = useTranslation();
  const getNames = useModuleNames();

  const save = async (module: TModule, isOn: boolean) => {
    if (!modules) return;
    const alongside = isOn ? [module.needs] : module.needed_by;
    setIsSaving(true);
    // The switch moves right away. The answer, or a reload after an error, has the last word
    void setModules({
      modules: modules.map((row) =>
        row.key === module.key || alongside.includes(row.key) ? { ...row, is_on: isOn } : row
      ),
      changed: [],
    });
    try {
      const saved = await moduleSwitchesService.set(workspaceSlug, module.key, isOn);
      await setModules(saved);
      // Empty when someone else was faster
      const changed = saved.changed.length > 0 ? saved.changed : [module.key];
      setToast({
        type: "success",
        title: t(isOn ? "module_switches.turned_on" : "module_switches.turned_off", { modules: getNames(changed) }),
      });
    } catch (saveError) {
      showErrorToast(t("module_switches.failed"), saveError, t("client_portal.common.try_again"));
      void mutate();
    } finally {
      setIsSaving(false);
      setTurningOff(undefined);
    }
  };

  const renderControl = (module: TModule) => {
    if (!module.can_switch)
      return <span className="text-body-xs-regular text-tertiary">{t("module_switches.always_on")}</span>;
    return (
      <Switch
        size="sm"
        checked={module.is_on}
        disabled={isSaving}
        onCheckedChange={(checked) => (checked ? void save(module, true) : setTurningOff(module))}
      />
    );
  };

  const getDescription = (module: TModule) => {
    const about = t(`module_switches.about.${module.key}`);
    if (!module.needs || module.is_on) return about;
    return `${about} ${t("module_switches.needs", { module: getNames([module.needs]) })}`;
  };

  const renderModules = () => {
    if (error && !modules) return <PortalLoadError onRetry={() => void mutate()} />;
    if (!modules) return <PortalListLoader />;
    return (
      <div className="flex flex-col divide-y divide-subtle border-y border-subtle">
        {modules.map((module) => (
          <SettingsControlItem
            key={module.key}
            title={t(`module_switches.names.${module.key}`)}
            description={getDescription(module)}
            control={renderControl(module)}
          />
        ))}
      </div>
    );
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="modules" description={t("module_switches.description")}>
      {renderModules()}
      <TurnOffDialog
        module={turningOff}
        isSaving={isSaving}
        onClose={() => setTurningOff(undefined)}
        onConfirm={async () => {
          if (turningOff) await save(turningOff, false);
        }}
      />
    </WorkspaceSettingsPageFrame>
  );
}
