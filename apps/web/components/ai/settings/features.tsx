/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
// local imports
import { AI_FEATURES } from "../helper";
import { AISettingsCard } from "./card";
import type { TAISettingsCardProps } from "./use-save-settings";
import { useSaveSettings } from "./use-save-settings";

/** The four kinds of help, each with its own switch. A switch saves right away. */
export function AIFeatures(props: TAISettingsCardProps) {
  const { workspaceSlug, settings, onSaved } = props;
  // hooks
  const { t } = useTranslation();
  const { save, isSaving } = useSaveSettings({ workspaceSlug, onSaved });

  return (
    <AISettingsCard
      title={t("ai_assistant.settings.help.title")}
      description={t(`ai_assistant.settings.help.${settings.is_on ? "description" : "while_off"}`)}
    >
      <div className="-ms-2 flex flex-col gap-4">
        {AI_FEATURES.map((feature) => (
          <SwitchField
            key={feature}
            size="lg"
            switchSize="sm"
            label={t(`ai_assistant.features.${feature}`)}
            description={t(`ai_assistant.settings.help.${feature}`)}
            checked={settings.features.includes(feature)}
            disabled={!settings.is_on}
            readOnly={isSaving}
            onCheckedChange={(isOn) =>
              void save({
                features: AI_FEATURES.filter((key) => (key === feature ? isOn : settings.features.includes(key))),
              })
            }
          />
        ))}
      </div>
    </AISettingsCard>
  );
}
