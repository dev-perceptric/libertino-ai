/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { getReportUrl } from "@/components/reports/helper";
// hooks
import { useReports } from "@/hooks/use-reports";

// A project with more keeps the rest on the Reports page
const MAX_REPORTS = 20;

/** The reports that are about this project only. Nothing at all when there are none. */
export function ProjectReports(props: { workspaceSlug: string; projectId: string }) {
  const { workspaceSlug, projectId } = props;
  const { t } = useTranslation();
  const { data } = useReports(workspaceSlug, { project: projectId, limit: MAX_REPORTS });

  if (!data?.results.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-body-sm-semibold text-primary">{t("reports.title")}</h2>
      <ul className="flex flex-col gap-2">
        {data.results.map(({ id, name, text }) => (
          <li key={id} className="flex min-w-0 flex-col">
            <Link
              href={getReportUrl(workspaceSlug, id)}
              className="truncate rounded-xs text-body-sm-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
              title={name}
            >
              {name}
            </Link>
            {text && <span className="text-body-xs-regular break-words text-tertiary">{text}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
