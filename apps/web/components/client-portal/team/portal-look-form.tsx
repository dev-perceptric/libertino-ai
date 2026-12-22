/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPortalSummary } from "@plane/types";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { AccentColorField } from "./accent-color-field";
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

type Props = {
  workspaceSlug: string;
  settings: TPortalSummary;
  onSaved: (settings: TPortalSummary) => void;
};

/** The name, words and colour clients see. The logo is the workspace's own. */
export function PortalLookForm(props: Props) {
  const { workspaceSlug, settings, onSaved } = props;
  // states
  const [name, setName] = useState(settings.name);
  const [welcomeMessage, setWelcomeMessage] = useState(settings.welcome_message);
  const [accentColor, setAccentColor] = useState(settings.accent_color);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const hasChanges =
    name !== settings.name || welcomeMessage !== settings.welcome_message || accentColor !== settings.accent_color;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const trimmedName = name.trim();
      const saved = await clientsService.updatePortalSettings(workspaceSlug, {
        // Without a name of its own, the portal follows the workspace's name
        name: trimmedName === settings.workspace_name ? "" : trimmedName,
        welcome_message: welcomeMessage.trim(),
        accent_color: accentColor,
      });
      setName(saved.name);
      setWelcomeMessage(saved.welcome_message);
      onSaved(saved);
      setToast({ type: "success", title: t("client_portal.settings.saved") });
    } catch (error) {
      showErrorToast(t("client_portal.settings.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-6">
      <InputField
        size="lg"
        orientation="vertical"
        name="name"
        label={t("client_portal.settings.name")}
        description={t("client_portal.settings.name_description")}
        placeholder={settings.workspace_name}
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <TextAreaField
        size="lg"
        name="welcome_message"
        label={t("client_portal.settings.welcome")}
        description={t("client_portal.settings.welcome_description")}
        placeholder={t("client_portal.home.default_message", { portal: name || settings.workspace_name })}
        autoResize
        rows={3}
        maxRows={8}
        maxLength={500}
        value={welcomeMessage}
        onChange={(e) => setWelcomeMessage(e.target.value)}
      />
      <AccentColorField value={accentColor} onChange={setAccentColor} />
      <div>
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSubmitting}
          disabled={!hasChanges}
        />
      </div>
    </form>
  );
}
