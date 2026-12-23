/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { HealthBadge } from "@/components/project-overview/health-badge";
import { useDates } from "@/components/project-overview/helper";
// local imports
import { usePortalUpdates } from "./context";

/** What the team wrote about the client's projects, the latest for each. */
export function PortalUpdates() {
  // hooks
  const { data } = usePortalUpdates();
  const { t } = useTranslation();
  const { formatAgo } = useDates();

  // Nothing new comes from a closed project
  const updates = data?.filter((update) => !update.is_closed);

  if (!updates?.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex min-h-7 items-center text-body-sm-semibold text-tertiary">
        {t("project_overview.portal.title")}
      </h2>
      <ul className="flex flex-col gap-3">
        {updates.map((update) => (
          <li key={update.id} className="flex flex-col gap-1.5 rounded-lg border border-subtle px-4 py-3.5">
            <div className="flex items-center gap-2">
              <span className="min-w-0 truncate text-body-sm-medium text-primary">{update.project_name}</span>
              <HealthBadge health={update.health} />
            </div>
            <p className="text-body-sm-regular break-words whitespace-pre-wrap text-secondary">{update.text}</p>
            <span className="text-caption-md-regular text-tertiary">
              {[update.author, formatAgo(update.created_at)].filter(Boolean).join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
