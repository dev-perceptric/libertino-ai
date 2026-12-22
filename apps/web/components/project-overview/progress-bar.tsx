/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TProjectOverview } from "@plane/types";
import { cn } from "@plane/utils";

const PARTS: { key: keyof TProjectOverview["counts"]; color: string }[] = [
  { key: "todo", color: "bg-current text-placeholder" },
  { key: "started", color: "bg-info-primary" },
  { key: "waiting", color: "bg-warning-primary" },
  { key: "done", color: "bg-success-primary" },
];

/** Where the work stands, in one bar. */
export function ProjectProgressBar(props: { counts: TProjectOverview["counts"]; hasClient: boolean }) {
  const { counts, hasClient } = props;
  const { t } = useTranslation();
  const parts = PARTS.filter(({ key }) => key !== "waiting" || hasClient || counts.waiting > 0);
  const isEmpty = parts.every(({ key }) => !counts[key]);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-sm-semibold text-primary">{t("project_overview.progress.label")}</h2>
      {isEmpty ? (
        <p className="text-body-xs-regular text-tertiary">{t("project_overview.progress.empty")}</p>
      ) : (
        <>
          {/* The legend below says the same in words */}
          <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm">
            {parts.map(
              ({ key, color }) =>
                counts[key] > 0 && (
                  <span key={key} className={cn("min-w-1 rounded-xs", color)} style={{ flexGrow: counts[key] }} />
                )
            )}
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
            {parts.map(({ key, color }) => (
              <li key={key} className="flex items-center gap-1.5 text-caption-md-regular text-tertiary">
                <span aria-hidden className={cn("size-2 rounded-xs", color)} />
                {t(`project_overview.progress.${key}`)}
                <span className="text-caption-md-medium text-primary tabular-nums">{counts[key]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
