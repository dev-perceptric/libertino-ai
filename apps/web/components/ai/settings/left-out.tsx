/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { isEqual } from "lodash-es";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useClients } from "@/hooks/use-clients";
// local imports
import { AISettingsCard } from "./card";
import type { TAISettingsCardProps } from "./use-save-settings";
import { useSaveSettings } from "./use-save-settings";

type TOption = { id: string; name: string };

const getId = (option: TOption) => option.id;
const getName = (option: TOption) => option.name;

type TPickerProps = {
  label: string;
  hint?: string;
  placeholder: string;
  options: TOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
};

function Picker(props: TPickerProps) {
  const { options, value, onChange, ...fieldProps } = props;
  // plane hooks
  const { t } = useTranslation();
  // Someone else can have left out a private project. It stays left out, without showing up here
  const known = value.filter((id) => options.some((option) => option.id === id));
  const unknown = value.filter((id) => !known.includes(id));

  return (
    <ComboboxField<string, TOption>
      multiple
      size="lg"
      items={options}
      value={known}
      onValueChange={(ids) => onChange([...ids, ...unknown])}
      getItemValue={getId}
      getItemLabel={getName}
      empty={t("ai_assistant.settings.left_out.none_found")}
      searchLabel={t("common.search.label")}
      selectAllLabel={t("ai_assistant.settings.left_out.select_all")}
      overflowLabel={(count) => t("ai_assistant.settings.left_out.more", { count })}
      {...fieldProps}
    />
  );
}

/** Projects and clients nothing is ever sent about. */
export const AILeftOut = observer(function AILeftOut(props: TAISettingsCardProps) {
  const { workspaceSlug, settings, onSaved } = props;
  // states
  const [pickedProjects, setPickedProjects] = useState<string[]>();
  const [pickedClients, setPickedClients] = useState<string[]>();
  // hooks
  const { t } = useTranslation();
  const { workspaceProjectIds, getProjectById } = useProject();
  const { data: clients } = useClients(workspaceSlug);
  const { save, isSaving } = useSaveSettings({ workspaceSlug, onSaved });
  // derived values
  const projectIds = pickedProjects ?? settings.left_out_project_ids;
  const clientIds = pickedClients ?? settings.left_out_client_ids;
  const projects = (workspaceProjectIds ?? []).map((id) => ({ id, name: getProjectById(id)?.name ?? "" }));
  const hasChanges =
    !isEqual([...projectIds].sort(), [...settings.left_out_project_ids].sort()) ||
    !isEqual([...clientIds].sort(), [...settings.left_out_client_ids].sort());

  const handleSave = async () => {
    if (!(await save({ left_out_project_ids: projectIds, left_out_client_ids: clientIds }))) return;
    setPickedProjects(undefined);
    setPickedClients(undefined);
  };

  return (
    <AISettingsCard
      title={t("ai_assistant.settings.left_out.title")}
      description={t("ai_assistant.settings.left_out.description")}
    >
      <Picker
        label={t("ai_assistant.settings.left_out.projects")}
        placeholder={t("ai_assistant.settings.left_out.projects_placeholder")}
        options={projects}
        value={projectIds}
        onChange={setPickedProjects}
        disabled={isSaving}
      />
      <Picker
        label={t("ai_assistant.settings.left_out.clients")}
        hint={t("ai_assistant.settings.left_out.clients_hint")}
        placeholder={t("ai_assistant.settings.left_out.clients_placeholder")}
        options={clients ?? []}
        value={clientIds}
        onChange={setPickedClients}
        disabled={isSaving}
      />
      <div>
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("ai_assistant.settings.left_out.save")}
          loading={isSaving}
          disabled={!hasChanges}
          onClick={() => void handleSave()}
        />
      </div>
    </AISettingsCard>
  );
});
