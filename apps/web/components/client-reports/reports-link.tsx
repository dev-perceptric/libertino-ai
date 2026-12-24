/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// hooks
import { useCanMakeClientReports } from "@/hooks/use-client-reports";
// local imports
import { getReportsUrl } from "./helper";

/** The way from the reports of the team to the ones for clients. */
export function ClientReportsLink({ workspaceSlug }: { workspaceSlug: string }) {
  // hooks
  const { t } = useTranslation();
  const canMake = useCanMakeClientReports(workspaceSlug);
  if (!canMake) return null;
  return (
    <Link
      href={getReportsUrl(workspaceSlug)}
      className="flex items-center justify-between gap-3 rounded-lg border border-subtle bg-surface-1 px-3 py-2.5 outline-none hover:bg-layer-1 focus-visible:ring-2 focus-visible:ring-accent-strong"
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body-sm-medium text-primary">{t("client_reports.title")}</span>
        <span className="text-body-xs-regular text-tertiary">{t("client_reports.about")}</span>
      </span>
      <ChevronRightOutline aria-hidden className="size-4 shrink-0 text-tertiary" />
    </Link>
  );
}
