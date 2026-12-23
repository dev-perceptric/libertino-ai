/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TAIProvider } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { dayOf } from "@/components/time-tracking/helper";
// local imports
import { hasWorkingKey } from "../helper";
import { AI_PROVIDER_IDS, AI_PROVIDERS } from "../providers";
import { AISettingsCard } from "./card";
import type { TAISettingsCardProps } from "./use-save-settings";
import { useSaveSettings } from "./use-save-settings";

const FIELDS = ["api_key", "provider", "uses_server_key", "quick_model", "strong_model"];

/** Which provider answers, and the key to ask it with. Nobody can read a saved key back, admins included. */
export function AIConnect(props: TAISettingsCardProps) {
  const { workspaceSlug, settings, onSaved } = props;
  const isConnected = hasWorkingKey(settings);
  // refs
  const keyRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const goesToStatus = useRef(false);
  // states
  const [pickedProvider, setPickedProvider] = useState<TAIProvider>();
  const [key, setKey] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [question, setQuestion] = useState<"remove" | "change">();
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const { save, isSaving, errorOf, clearError } = useSaveSettings({ workspaceSlug, onSaved });
  // derived values
  const provider = pickedProvider ?? (settings.provider || AI_PROVIDER_IDS[0]);
  const { name, keyUrl } = AI_PROVIDERS[provider];
  const serverProvider = settings.server_provider;
  const showsForm = !isConnected || isTyping;
  const error = FIELDS.map(errorOf).find(Boolean);

  // The button that opens this field is gone by then, so the focus goes on here
  useEffect(() => {
    if (isTyping) keyRef.current?.focus();
  }, [isTyping]);

  // The form disappears with the button that had the focus. The new settings can arrive before or after `closeForm`,
  // so every render looks whether it's time
  useEffect(() => {
    if (!goesToStatus.current || showsForm) return;
    goesToStatus.current = false;
    statusRef.current?.focus();
  });

  const reset = () => {
    setKey("");
    setIsTyping(false);
    setPickedProvider(undefined);
    setQuestion(undefined);
    clearError();
  };

  const closeForm = () => {
    goesToStatus.current = true;
    reset();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    if (await save({ provider, api_key: key.trim() }, FIELDS)) closeForm();
  };

  const handleProvider = (next: TAIProvider | null) => {
    if (!next) return;
    clearError();
    setPickedProvider(next);
    // Without a key nothing is lost, so there's nothing to ask
    if (isConnected && next !== settings.provider) setQuestion("change");
  };

  return (
    <AISettingsCard
      title={t("ai_assistant.settings.connect.title")}
      description={t("ai_assistant.settings.connect.description")}
    >
      <SelectField<TAIProvider>
        size="lg"
        label={t("ai_assistant.settings.connect.provider")}
        options={AI_PROVIDER_IDS.map((id) => ({ value: id, label: AI_PROVIDERS[id].name }))}
        value={provider}
        onValueChange={handleProvider}
        disabled={isSaving}
      />
      {isConnected && !isTyping && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p ref={statusRef} tabIndex={-1} className="text-body-xs-regular text-secondary outline-none">
            {settings.uses_server_key
              ? t("ai_assistant.settings.connect.uses_server_key", { provider: name })
              : t("ai_assistant.settings.connect.key_added", {
                  date: settings.key_added_at ? formatDate(dayOf(settings.key_added_at)) : "",
                })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t(`ai_assistant.settings.connect.${settings.uses_server_key ? "use_own_key" : "replace"}`)}
              onClick={() => setIsTyping(true)}
            />
            {!settings.uses_server_key && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("ai_assistant.settings.connect.remove")}
                onClick={() => setQuestion("remove")}
              />
            )}
          </div>
        </div>
      )}
      {settings.uses_server_key && !isConnected && (
        <p className="text-body-xs-regular text-danger-primary">{t("ai_assistant.settings.connect.server_key_gone")}</p>
      )}
      {showsForm && (
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
          <InputField
            size="lg"
            orientation="vertical"
            type="password"
            name="api_key"
            autoComplete="off"
            spellCheck={false}
            ref={keyRef}
            label={t("ai_assistant.settings.connect.key")}
            placeholder={t("ai_assistant.settings.connect.key_placeholder")}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              clearError();
            }}
            error={error}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <Button
              type="submit"
              variant="primary"
              size="md"
              stretch="auto"
              label={t(`ai_assistant.settings.connect.${isSaving ? "checking" : "save_key"}`)}
              loading={isSaving}
              disabled={!key.trim()}
            />
            {isTyping && (
              <Button
                variant="secondary"
                size="md"
                stretch="auto"
                label={t("cancel")}
                onClick={closeForm}
                disabled={isSaving}
              />
            )}
            <AnchorButton
              variant="primary"
              size="md"
              external
              href={keyUrl}
              label={t("ai_assistant.settings.connect.get_key", { provider: name })}
            />
          </div>
        </form>
      )}
      {serverProvider && !(settings.uses_server_key && isConnected) && (
        <div className="flex flex-col items-start gap-1.5 border-t border-subtle pt-4">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("ai_assistant.settings.connect.use_server_key", { provider: AI_PROVIDERS[serverProvider].name })}
            loading={isSaving}
            onClick={() => void save({ uses_server_key: true }, FIELDS).then((isSaved) => isSaved && closeForm())}
          />
          <p className="text-caption-md-regular text-tertiary">
            {t("ai_assistant.settings.connect.use_server_key_description")}
          </p>
        </div>
      )}
      <ConfirmDialog
        isOpen={question === "remove"}
        handleClose={() => setQuestion(undefined)}
        handleSubmit={async () => {
          await save({ api_key: "" });
          reset();
        }}
        isSubmitting={isSaving}
        title={t("ai_assistant.settings.connect.remove_title")}
        content={t("ai_assistant.settings.connect.remove_description")}
        primaryButtonText={{
          default: t("ai_assistant.settings.connect.remove"),
          loading: t("ai_assistant.settings.connect.remove"),
        }}
      />
      <ConfirmDialog
        isOpen={question === "change"}
        variant="warning"
        handleClose={reset}
        handleSubmit={async () => {
          await save({ provider });
          reset();
        }}
        isSubmitting={isSaving}
        title={t("ai_assistant.settings.connect.change_title", { provider: name })}
        content={t("ai_assistant.settings.connect.change_description")}
        primaryButtonText={{
          default: t("ai_assistant.settings.connect.change"),
          loading: t("ai_assistant.settings.connect.change"),
        }}
      />
    </AISettingsCard>
  );
}
