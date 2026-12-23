/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useTranslation } from "@plane/i18n";
import type { TAIAdminSettings } from "@plane/types";
// local imports
import { AI_FEATURES } from "../helper";
import { AI_PROVIDERS } from "../providers";
import { AISettingsCard } from "./card";

/** What leaves the app, and when. It's first on the page, so nobody turns AI on without having seen it. */
export function AISends(props: { settings: TAIAdminSettings }) {
  const { provider } = props.settings;
  // plane hooks
  const { t } = useTranslation();
  const name = provider ? AI_PROVIDERS[provider].name : t("ai_assistant.settings.sends.your_provider");

  return (
    <AISettingsCard
      title={t("ai_assistant.settings.sends.title")}
      description={t("ai_assistant.settings.sends.description", { provider: name })}
    >
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
        {AI_FEATURES.map((feature) => (
          <div key={feature} className="flex flex-col gap-0.5 sm:contents">
            <dt className="text-body-xs-medium text-primary">{t(`ai_assistant.features.${feature}`)}</dt>
            <dd className="text-body-xs-regular text-secondary">{t(`ai_assistant.settings.sends.${feature}`)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1 border-t border-subtle pt-4 text-body-xs-regular text-secondary">
        <p>{t("ai_assistant.settings.sends.never")}</p>
        <p>{t("ai_assistant.settings.sends.careful")}</p>
      </div>
    </AISettingsCard>
  );
}
