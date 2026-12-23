/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { PagesOutline } from "@makeplane/propel/icons";
import { Logo } from "@plane/blocks/emoji-icon-picker";
import type { TPortalDocument } from "@plane/types";

/** The emoji or icon the team gave a page. */
export function DocumentLogo(props: { logo: TPortalDocument["logo"]; size: number }) {
  const { logo, size } = props;

  if (!logo.in_use) return <PagesOutline className="size-4 text-tertiary" />;
  return <Logo logo={{ ...logo, in_use: logo.in_use }} size={size} type="lucide" />;
}
