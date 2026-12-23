/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TAIError, TAIErrorCode } from "@plane/types";

/** The text for each code, and the name it can't do without. */
const TEXTS: Record<TAIErrorCode, { key: string; needs?: "provider" | "person" }> = {
  off: { key: "ai_assistant.errors.off" },
  feature_off: { key: "ai_assistant.errors.feature_off" },
  left_out: { key: "ai_assistant.errors.left_out" },
  left_out_client: { key: "ai_assistant.errors.left_out_client" },
  limit_reached: { key: "ai_assistant.errors.limit_reached" },
  empty: { key: "ai_assistant.errors.empty" },
  only_kept: { key: "ai_assistant.errors.only_kept" },
  not_shared: { key: "ai_assistant.errors.not_shared" },
  nothing_to_write: { key: "ai_assistant.errors.nothing_to_write" },
  too_long: { key: "ai_assistant.errors.too_long" },
  refused: { key: "ai_assistant.errors.refused", needs: "provider" },
  too_fast: { key: "ai_assistant.errors.too_fast" },
  bad_key: { key: "ai_assistant.errors.bad_key", needs: "provider" },
  no_key: { key: "ai_assistant.errors.no_key" },
  no_model: { key: "ai_assistant.errors.no_model" },
  no_credit: { key: "ai_assistant.errors.no_credit", needs: "provider" },
  busy: { key: "ai_assistant.errors.busy", needs: "provider" },
  unreachable: { key: "ai_assistant.errors.unreachable", needs: "provider" },
  too_slow: { key: "ai_assistant.errors.too_slow", needs: "provider" },
  unusable: { key: "ai_assistant.errors.unusable" },
  already_added: { key: "ai_assistant.errors.already_added" },
  client_changed: { key: "ai_assistant.errors.client_changed" },
  person_gone: { key: "ai_assistant.errors.person_gone", needs: "person" },
  invalid: { key: "ai_assistant.errors.invalid" },
  settings_changed: { key: "ai_assistant.errors.settings_changed" },
  not_here: { key: "ai_assistant.errors.not_here" },
  no_server_key: { key: "ai_assistant.errors.no_server_key" },
  key_not_stored: { key: "ai_assistant.errors.key_not_stored" },
  provider_needed: { key: "ai_assistant.errors.provider_needed" },
  key_needed: { key: "ai_assistant.errors.key_needed" },
  models_needed: { key: "ai_assistant.errors.models_needed" },
  prices_needed: { key: "ai_assistant.errors.prices_needed" },
  limit_needed: { key: "ai_assistant.errors.limit_needed" },
  key_refused: { key: "ai_assistant.errors.key_refused" },
  model_refused: { key: "ai_assistant.errors.model_refused" },
};

/** What went wrong, in the reader's language. The server's own words are for a code this version doesn't know. */
export const useAIErrorText = (): ((error: TAIError) => string) => {
  const { t } = useTranslation();
  return useCallback(
    (error) => {
      // A newer server can send a code that isn't in the list
      const text: (typeof TEXTS)[TAIErrorCode] | undefined = error.code && TEXTS[error.code];
      const name = text?.needs && error[text.needs];
      if (text && (name || !text.needs)) return t(text.key, name ? { [text.needs ?? ""]: name } : undefined);
      return error.error ?? t("ai_assistant.common.failed_description");
    },
    [t]
  );
};

/** Asking the same again gives the same answer, until someone changes the text or the settings. */
const LASTING: ReadonlySet<TAIErrorCode> = new Set<TAIErrorCode>([
  "off",
  "feature_off",
  "left_out",
  "left_out_client",
  "limit_reached",
  "empty",
  "only_kept",
  "not_shared",
  "nothing_to_write",
  "too_long",
  "bad_key",
  "no_key",
  "no_model",
  "no_credit",
]);

/** Why there's no answer, and "Try again" where that can help. */
export function AIErrorNote(props: { error: TAIError; onRetry: () => void }) {
  const { error, onRetry } = props;
  // hooks
  const { t } = useTranslation();
  const textOf = useAIErrorText();
  const canRetry = !error.code || !LASTING.has(error.code);

  return (
    <Banner
      placement="inline"
      variant="danger"
      title={textOf(error)}
      actions={
        canRetry ? (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("ai_assistant.common.try_again")}
            onClick={onRetry}
          />
        ) : undefined
      }
    />
  );
}
