/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";

/** Someone started a credit note for this invoice already. There can be one at a time. */
export function HasDraft({ workspaceSlug, draftId }: { workspaceSlug: string; draftId: string }) {
  // hooks
  const { t } = useTranslation();

  return (
    <p role="alert" className="flex flex-wrap gap-x-2 text-body-xs-regular text-danger-primary">
      {t("invoices.fix.has_draft")}
      <Link
        href={`/${workspaceSlug}/invoices/${draftId}/`}
        className="rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {t("invoices.fix.open_draft")}
      </Link>
    </p>
  );
}
