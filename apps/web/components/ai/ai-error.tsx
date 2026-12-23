/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TAIError, TAIErrorCode } from "@plane/types";

/** Asking the same again gives the same answer, until someone changes the text or the settings. */
const LASTING: ReadonlySet<TAIErrorCode> = new Set<TAIErrorCode>([
  "off",
  "feature_off",
  "left_out",
  "limit_reached",
  "empty",
  "too_long",
  "bad_key",
  "no_model",
  "no_credit",
]);

/** Why there's no answer, in the server's words, and "Try again" where that can help. */
export function AIErrorNote(props: { error: TAIError; onRetry: () => void }) {
  const { error, onRetry } = props;
  // plane hooks
  const { t } = useTranslation();
  const canRetry = !error.code || !LASTING.has(error.code);

  return (
    <Banner
      placement="inline"
      variant="danger"
      title={error.error ?? t("ai_assistant.common.failed_description")}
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
