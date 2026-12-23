/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { ReplyOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";

/** What someone asked to change about hours they sent back. */
export function SentBackNote(props: { note: string }) {
  // hooks
  const { t } = useTranslation();
  return (
    <p className="flex items-start gap-2 rounded-lg border border-warning-strong bg-warning-subtle px-3 py-2.5 text-body-xs-regular text-primary">
      <ReplyOutline className="mt-0.5 size-3.5 shrink-0 text-warning-primary" aria-hidden />
      <span className="min-w-0 break-words whitespace-pre-line">
        {t("time_weeks.entry.to_change", { note: props.note })}
      </span>
    </p>
  );
}
