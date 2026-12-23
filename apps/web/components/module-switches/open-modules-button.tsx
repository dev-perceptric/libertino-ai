/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { useTranslation } from "@plane/i18n";

/** To the settings where admins turn modules on and off. */
export function OpenModulesButton(props: { workspaceSlug: string; variant?: "primary" | "secondary" }) {
  const { workspaceSlug, variant = "secondary" } = props;
  const { t } = useTranslation();

  return (
    <AnchorButton
      variant={variant}
      size="lg"
      label={t("module_switches.off.action")}
      render={<Link href={`/${workspaceSlug}/settings/modules/`} />}
    />
  );
}
