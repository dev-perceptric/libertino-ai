/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Github } from "@makeplane/propel/icons";
import { REPOSITORY_URL } from "@plane/constants";
import { useTranslation } from "@plane/i18n";

export function StarUsOnGitHubLink() {
  // plane hooks
  const { t } = useTranslation();
  const label = t("home.star_us_on_github");

  return (
    <IconButton
      variant="ghost"
      size="md"
      nativeButton={false}
      render={<a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" aria-label={label} />}
      icon={<Icon icon={Github} />}
      aria-label={label}
    />
  );
}
