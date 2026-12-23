/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Controller, useForm } from "react-hook-form";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { IFormattedInstanceConfiguration, TInstanceAIConfigurationKeys } from "@plane/types";
// components
import { ControllerInput } from "@/components/common/controller-input";
// hooks
import { useInstance } from "@/hooks/store";

type IInstanceAIForm = {
  config: IFormattedInstanceConfiguration;
};

type AIFormValues = Record<TInstanceAIConfigurationKeys, string>;

const PROVIDERS = [
  { value: "anthropic", name: "Claude", keyUrl: "https://platform.claude.com/settings/keys" },
  { value: "openai", name: "OpenAI", keyUrl: "https://platform.openai.com/api-keys" },
  { value: "gemini", name: "Google", keyUrl: "https://aistudio.google.com/apikey" },
];

export function InstanceAIForm(props: IInstanceAIForm) {
  const { config } = props;
  const { t } = useTranslation();
  // store
  const { updateInstanceConfigurations } = useInstance();
  // form data
  const {
    handleSubmit,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<AIFormValues>({
    defaultValues: {
      LLM_PROVIDER: config["LLM_PROVIDER"],
      LLM_API_KEY: config["LLM_API_KEY"],
    },
  });
  const provider = PROVIDERS.find(({ value }) => value === watch("LLM_PROVIDER"));

  const onSubmit = async (formData: AIFormValues) => {
    try {
      await updateInstanceConfigurations(formData);
      setToast({ type: "success", title: t("ai_assistant.settings.saved"), message: t("ai_assistant.server.saved") });
    } catch {
      setToast({
        type: "error",
        title: t("ai_assistant.common.not_saved"),
        message: t("ai_assistant.common.failed_description"),
      });
    }
  };

  return (
    <div className="flex flex-col items-start gap-8">
      <p className="text-body-sm-regular text-secondary">{t("ai_assistant.server.who_pays")}</p>
      <div className="grid w-full max-w-3xl gap-x-12 gap-y-8 md:grid-cols-2">
        <Controller
          control={control}
          name="LLM_PROVIDER"
          render={({ field: { value, onChange } }) => (
            <SelectField
              size="lg"
              label={t("ai_assistant.settings.connect.provider")}
              placeholder={t("ai_assistant.server.pick_provider")}
              options={PROVIDERS.map((option) => ({ value: option.value, label: option.name }))}
              value={value}
              onValueChange={(picked) => onChange(picked ?? "")}
            />
          )}
        />
        <ControllerInput
          control={control}
          type="password"
          name="LLM_API_KEY"
          label={t("ai_assistant.settings.connect.key")}
          description={
            provider && (
              <a
                href={provider.keyUrl}
                target="_blank"
                className="text-accent-primary hover:underline"
                rel="noreferrer"
              >
                {t("ai_assistant.settings.connect.get_key", { provider: provider.name })}
              </a>
            )
          }
          placeholder={t("ai_assistant.settings.connect.key_placeholder")}
          error={Boolean(errors.LLM_API_KEY)}
          required={false}
        />
      </div>
      <Button
        variant="primary"
        size="md"
        stretch="auto"
        onClick={(e) => void handleSubmit(onSubmit)(e)}
        loading={isSubmitting}
        label={t("ai_assistant.settings.left_out.save")}
      />
    </div>
  );
}
