/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TAIAdminSettings, TAIModel, TAIModelKind, TAISettingsPayload } from "@plane/types";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { useAIErrorText } from "../ai-error";
import { parseAmount, showAmount, twoReadings } from "../amount";
import { isReady, toAIError } from "../helper";
import { AI_PROVIDERS } from "../providers";
import { AISettingsCard } from "./card";
import type { TAISettingsCardProps } from "./use-save-settings";
import { useSaveSettings } from "./use-save-settings";

const aiService = new AIService();

/** Where a link to the monthly limit goes. Without a list of models only the card is there. */
export const LIMIT_FIELD_ID = "ai-monthly-limit";
export const MODELS_CARD_ID = "ai-models";

const KINDS: readonly TAIModelKind[] = ["quick", "strong"];
const SIDES = ["input", "output"] as const;

type TPriceField = `${TAIModelKind}_${(typeof SIDES)[number]}_price`;
type TField = `${TAIModelKind}_model` | TPriceField | "monthly_limit";

const PRICE_FIELDS = KINDS.flatMap((kind) => SIDES.map((side): TPriceField => `${kind}_${side}_price`));
const FIELDS: readonly TField[] = ["quick_model", "strong_model", ...PRICE_FIELDS, "monthly_limit"];

const getModelId = (model: TAIModel) => model.id;
const getModelName = (model: TAIModel) => model.name;

const valuesOf = (settings: TAIAdminSettings): Record<TField, string> => ({
  quick_model: settings.quick_model,
  strong_model: settings.strong_model,
  quick_input_price: showAmount(settings.quick_input_price),
  quick_output_price: showAmount(settings.quick_output_price),
  strong_input_price: showAmount(settings.strong_input_price),
  strong_output_price: showAmount(settings.strong_output_price),
  monthly_limit: showAmount(settings.monthly_limit),
});

/** Which models answer, what they cost, and the amount to stop at. */
export function AIModels(props: TAISettingsCardProps) {
  const { workspaceSlug, settings, onSaved } = props;
  const savedValues = valuesOf(settings);
  // states
  const [changes, setChanges] = useState<Partial<Record<TField, string>>>({});
  const [mistakes, setMistakes] = useState<Partial<Record<TField, string>>>({});
  // hooks
  const { t } = useTranslation();
  const textOf = useAIErrorText();
  const { save, isSaving, errorOf, clearError } = useSaveSettings({ workspaceSlug, onSaved });
  const { data, error, isLoading, mutate } = useSWR(
    // Another key can have other models
    `AI_MODELS_${workspaceSlug}_${settings.provider}_${settings.uses_server_key}_${settings.key_added_at}`,
    () => aiService.models(workspaceSlug),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  // derived values
  const values = { ...savedValues, ...changes };
  const changedFields = FIELDS.filter((field) => values[field] !== savedValues[field]);
  const canTurnOn = isReady(settings) && !settings.is_on && !changedFields.length;

  const change = (next: Partial<Record<TField, string>>) => {
    clearError();
    setChanges((current) => ({ ...current, ...next }));
    setMistakes((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !Object.keys(next).includes(field)))
    );
  };

  const pickModel = (kind: TAIModelKind, id: string | null) => {
    if (!id) return;
    const isSaved = id === savedValues[`${kind}_model`];
    // The old prices belong to the old model
    change({
      [`${kind}_model`]: id,
      [`${kind}_input_price`]: isSaved ? savedValues[`${kind}_input_price`] : "",
      [`${kind}_output_price`]: isSaved ? savedValues[`${kind}_output_price`] : "",
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found: Partial<Record<TField, string>> = {};
    const mistakeIn = (field: TField, message: string) => {
      const readings = twoReadings(values[field]);
      return readings ? t("ai_assistant.settings.models.two_amounts", readings) : message;
    };
    KINDS.forEach((kind) => {
      if (!values[`${kind}_model`]) found[`${kind}_model`] = t("ai_assistant.settings.models.pick");
    });
    PRICE_FIELDS.forEach((field) => {
      if (parseAmount(values[field]) === undefined)
        found[field] = mistakeIn(field, t("ai_assistant.settings.models.not_a_price"));
    });
    if (!parseAmount(values.monthly_limit))
      found.monthly_limit = mistakeIn("monthly_limit", t("ai_assistant.settings.models.not_a_limit"));
    setMistakes(found);
    if (Object.keys(found).length) return;
    // Only what changed goes along, because every model in there gets a test question
    const payload: TAISettingsPayload = Object.fromEntries(
      changedFields.map((field) => [
        field,
        field.endsWith("_model") ? values[field] : String(parseAmount(values[field]) ?? ""),
      ])
    );
    if (await save(payload, FIELDS)) setChanges({});
  };

  if (!settings.provider) return null;
  const provider = AI_PROVIDERS[settings.provider];

  const renderAmount = (field: TPriceField | "monthly_limit", label: string, description?: string) => (
    <InputField
      size="lg"
      orientation="vertical"
      id={field === "monthly_limit" ? LIMIT_FIELD_ID : undefined}
      name={field}
      inputMode="decimal"
      autoComplete="off"
      label={label}
      description={description}
      startIcon={<span aria-hidden>$</span>}
      value={values[field]}
      onChange={(e) => change({ [field]: e.target.value })}
      error={mistakes[field] ?? errorOf(field)}
      disabled={isSaving}
    />
  );

  return (
    <AISettingsCard
      id={MODELS_CARD_ID}
      title={t("ai_assistant.settings.models.title")}
      description={t("ai_assistant.settings.models.description")}
    >
      {isLoading ? (
        <Loader className="flex flex-col gap-3" aria-label={t("ai_assistant.settings.models.loading")}>
          <Loader.Item height="36px" width="100%" />
          <Loader.Item height="36px" width="100%" />
        </Loader>
      ) : error ? (
        <Banner
          placement="inline"
          variant="danger"
          title={t("ai_assistant.settings.models.load_failed")}
          description={textOf(toAIError(error))}
          actions={
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.common.try_again")}
              onClick={() => void mutate()}
            />
          }
        />
      ) : (
        <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
          <AnchorButton
            variant="primary"
            size="md"
            external
            href={provider.priceUrl}
            label={t("ai_assistant.settings.models.price_list", { provider: provider.name })}
          />
          {KINDS.map((kind) => {
            const model = values[`${kind}_model`];
            const models = data?.models ?? [];
            return (
              <fieldset key={kind} className="flex min-w-0 flex-col gap-3">
                <legend className="sr-only">{t(`ai_assistant.settings.models.${kind}`)}</legend>
                <ComboboxField<string, TAIModel>
                  size="lg"
                  label={t(`ai_assistant.settings.models.${kind}`)}
                  description={t(`ai_assistant.settings.models.${kind}_description`)}
                  placeholder={t("ai_assistant.settings.models.pick")}
                  // A model the provider took off its list stays readable
                  items={
                    !model || models.some(({ id }) => id === model) ? models : [{ id: model, name: model }, ...models]
                  }
                  value={model || null}
                  onValueChange={(id) => pickModel(kind, id)}
                  getItemValue={getModelId}
                  getItemLabel={getModelName}
                  empty={t("common.search.no_matches_found")}
                  searchLabel={t("common.search.label")}
                  error={mistakes[`${kind}_model`] ?? errorOf(`${kind}_model`)}
                  disabled={isSaving}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  {SIDES.map((side) => (
                    <div key={side}>
                      {renderAmount(`${kind}_${side}_price`, t(`ai_assistant.settings.models.${side}_price`))}
                    </div>
                  ))}
                </div>
              </fieldset>
            );
          })}
          <div className="border-t border-subtle pt-5">
            {renderAmount(
              "monthly_limit",
              t("ai_assistant.settings.models.limit"),
              t("ai_assistant.settings.models.limit_description")
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="primary"
              size="md"
              stretch="auto"
              label={t("ai_assistant.settings.models.save")}
              loading={isSaving}
              disabled={!changedFields.length}
            />
            {canTurnOn ? (
              <>
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("ai_assistant.settings.turn_on_now")}
                  loading={isSaving}
                  onClick={() => void save({ is_on: true })}
                />
                <p role="status" className="text-body-xs-regular text-secondary">
                  {t("ai_assistant.settings.still_off")}
                </p>
              </>
            ) : (
              <p className="text-caption-md-regular text-tertiary">{t("ai_assistant.settings.models.test")}</p>
            )}
          </div>
        </form>
      )}
    </AISettingsCard>
  );
}
