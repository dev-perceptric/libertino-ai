/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Button } from "@makeplane/propel/components/button";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
// components
import { SettingsHeading } from "@/components/settings/heading";
// local imports
import { hasWorkingKey, isReady } from "../helper";
import { AIConnect } from "./connect";
import { AIFeatures } from "./features";
import { AILeftOut } from "./left-out";
import { AIModels, LIMIT_FIELD_ID, MODELS_CARD_ID } from "./models";
import { AISends } from "./sends";
import { AILimitNotice, AIUsageCard } from "./usage";
import type { TAISettingsCardProps } from "./use-save-settings";
import { useSaveSettings } from "./use-save-settings";

const goToLimit = () => (document.getElementById(LIMIT_FIELD_ID) ?? document.getElementById(MODELS_CARD_ID))?.focus();

/** Everything an admin sets up for AI, in the order it has to happen. */
export function AISettingsRoot(props: TAISettingsCardProps) {
  const { settings } = props;
  // hooks
  const { t } = useTranslation();
  const { save, isSaving } = useSaveSettings(props);
  // derived values
  const canTurnOn = isReady(settings);
  const isConnected = hasWorkingKey(settings);

  return (
    <div className="flex flex-col gap-6">
      <SettingsHeading
        title={t("ai_assistant.settings.title")}
        description={t("ai_assistant.settings.description")}
        control={
          <div className="shrink-0 max-md:-ms-2 md:max-w-64">
            <SwitchField
              size="lg"
              switchSize="md"
              label={t("ai_assistant.settings.turn_on")}
              description={canTurnOn || settings.is_on ? undefined : t("ai_assistant.settings.not_ready")}
              checked={settings.is_on}
              disabled={!canTurnOn && !settings.is_on}
              readOnly={isSaving}
              onCheckedChange={(isOn) => void save({ is_on: isOn })}
            />
          </div>
        }
      />
      {settings.is_on && (
        <AILimitNotice
          cost={Number(settings.spent)}
          limit={Number(settings.monthly_limit)}
          month={settings.month}
          actions={
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.usage.change_limit")}
              onClick={goToLimit}
            />
          }
        />
      )}
      <AISends settings={settings} />
      <AIConnect {...props} />
      {isConnected && (
        <>
          {/* Another provider or key starts over with its own models */}
          <AIModels key={`${settings.provider}-${settings.uses_server_key}`} {...props} />
          <AIFeatures {...props} />
          <AILeftOut {...props} />
        </>
      )}
      <AIUsageCard {...props} />
    </div>
  );
}
