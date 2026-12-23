/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Controller, useForm } from "react-hook-form";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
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
  { value: "anthropic", label: "Claude", keyUrl: "https://platform.claude.com/settings/keys" },
  { value: "openai", label: "OpenAI", keyUrl: "https://platform.openai.com/api-keys" },
  { value: "gemini", label: "Google", keyUrl: "https://aistudio.google.com/apikey" },
];

export function InstanceAIForm(props: IInstanceAIForm) {
  const { config } = props;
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
      setToast({ type: "success", title: "Saved", message: "Workspaces can pick this key in their AI settings." });
    } catch {
      setToast({ type: "error", title: "That didn't save", message: "Something went wrong. Try again in a moment." });
    }
  };

  return (
    <div className="flex flex-col items-start gap-8">
      <p className="text-body-sm-regular text-secondary">
        Workspaces can use this key once their admin turns AI on. You pay for what they use.
      </p>
      <div className="grid w-full max-w-3xl gap-x-12 gap-y-8 md:grid-cols-2">
        <Controller
          control={control}
          name="LLM_PROVIDER"
          render={({ field: { value, onChange } }) => (
            <SelectField
              size="lg"
              label="Provider"
              placeholder="Pick a provider"
              options={PROVIDERS.map((option) => ({ value: option.value, label: option.label }))}
              value={value}
              onValueChange={(picked) => onChange(picked ?? "")}
            />
          )}
        />
        <ControllerInput
          control={control}
          type="password"
          name="LLM_API_KEY"
          label="API key"
          description={
            provider && (
              <a
                href={provider.keyUrl}
                target="_blank"
                className="text-accent-primary hover:underline"
                rel="noreferrer"
              >
                Get a key from {provider.label}
              </a>
            )
          }
          placeholder="Paste your key"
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
        label={isSubmitting ? "Saving" : "Save changes"}
      />
    </div>
  );
}
