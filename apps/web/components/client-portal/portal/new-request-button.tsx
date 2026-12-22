/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// local imports
import { usePortal } from "./context";

/** Hidden while the agency has no request types, because then there's nothing to fill in. */
export function NewRequestButton() {
  const { portal, preview, getPath } = usePortal();
  // plane hooks
  const { t } = useTranslation();

  if (preview || portal.companies.every((company) => company.request_types.length === 0)) return null;

  return (
    <Button
      variant="primary"
      size="md"
      stretch="auto"
      label={t("client_portal.request.new")}
      nativeButton={false}
      render={<Link href={getPath("requests/new")} />}
    />
  );
}
