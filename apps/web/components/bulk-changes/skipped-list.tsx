/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TSkippedWorkItems } from "@plane/types";

/** Work items that stay as they are, by reason. */
export function SkippedList(props: { skipped: TSkippedWorkItems[] }) {
  const { skipped } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <ul className="flex flex-col gap-3">
      {skipped.map(({ reason, count, items }) => (
        <li key={reason} className="flex flex-col gap-1">
          <p className="text-body-xs-medium text-primary">
            {t(`bulk_changes.skipped.${reason}`)}{" "}
            <span className="font-regular text-tertiary tabular-nums">({count})</span>
          </p>
          {items.length > 0 && (
            <ul className="flex flex-col gap-0.5 text-body-xs-regular text-secondary">
              {items.map((item) => (
                <li key={item.id} className="flex min-w-0 gap-2">
                  <span className="shrink-0 text-tertiary">{item.key}</span>
                  <span className="min-w-0 break-words">{item.name}</span>
                </li>
              ))}
              {count > items.length && (
                <li className="text-tertiary">{t("bulk_changes.skipped.more", { count: count - items.length })}</li>
              )}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
