/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";

/** Where something was found. It opens in a new tab, because an answer is gone once its dialog closes. */
export function SourceLink(props: { url: string; label: string }) {
  const { url, label } = props;
  // plane hooks
  const { t } = useTranslation();
  return (
    <Link
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("ai_assistant.common.new_tab", { name: label })}
      className="inline-flex min-h-6 max-w-full items-center rounded-sm px-1 text-caption-md-medium break-words text-accent-primary hover:underline"
    >
      {label}
    </Link>
  );
}
