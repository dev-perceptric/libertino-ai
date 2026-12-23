/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";

export type TSettingsError = { field?: string; message: string };

/** The frame around one part of the settings. */
export function SettingsBox(props: { id?: string; title: string; description?: ReactNode; children?: ReactNode }) {
  const { id, title, description, children } = props;

  return (
    <section id={id} aria-label={title} className="flex scroll-mt-6 flex-col gap-4 rounded-lg border border-subtle p-4">
      <div className="flex flex-col gap-1">
        <h4 className="text-body-sm-semibold text-primary">{title}</h4>
        {description && <p className="text-body-xs-regular text-tertiary">{description}</p>}
      </div>
      {children}
    </section>
  );
}

type Props = {
  id?: string;
  title: string;
  description?: ReactNode;
  /** Something is different from what's saved */
  isChanged: boolean;
  /** Someone who can look and not change: there's nothing to save. */
  isReadOnly?: boolean;
  /** Finds what's wrong before anything is sent. */
  check?: () => TSettingsError | undefined;
  /** Throws what the server said when it wasn't saved. */
  onSave: () => Promise<void>;
  children: (error: TSettingsError | undefined) => ReactNode;
};

/** One part of the settings with its own button, so a mistake in one doesn't hold up another. */
export function SettingsForm(props: Props) {
  const { id, title, description, isChanged, isReadOnly, check, onSave, children } = props;
  // states
  const [error, setError] = useState<TSettingsError | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = check?.();
    setError(found);
    if (found) return;
    setIsSaving(true);
    try {
      await onSave();
      setToast({ type: "success", title: t("billing_settings.saved"), message: title });
    } catch (problem) {
      const { field, error: message } = (problem ?? {}) as { field?: string; error?: string };
      setError({ field, message: message ?? t("client_portal.common.try_again") });
    }
    setIsSaving(false);
  };

  return (
    <SettingsBox id={id} title={title} description={description}>
      <form
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        onInput={() => setError(undefined)}
        className="flex flex-col gap-4"
      >
        {children(error)}
        {!isReadOnly && (
          <div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              stretch="auto"
              label={t("client_portal.common.save")}
              loading={isSaving}
              disabled={!isChanged}
            />
          </div>
        )}
      </form>
    </SettingsBox>
  );
}
