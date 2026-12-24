/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TPortalProposalRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { usePortal } from "@/components/client-portal/portal/context";
// local imports
import { useProposalTotal } from "../helper";

/** The proposals on Home that weren't answered yet. */
export function OpenProposals({ proposals }: { proposals: TPortalProposalRow[] }) {
  // hooks
  const { portal, getPath } = usePortal();
  const formatTotal = useProposalTotal();
  const formatDay = useDay();
  const { t } = useTranslation();

  return (
    <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
      {proposals.map((row) => (
        <li key={row.id}>
          <Link
            href={getPath(`proposals/${row.id}`)}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-body-sm-medium break-words text-primary">{row.title}</span>
              <span className="text-caption-md-regular break-words text-tertiary">
                {[
                  portal.companies.length > 1 && row.client_name,
                  row.valid_until &&
                    t(row.state === "expired" ? "proposals.answer.ended" : "proposals.portal.open_until", {
                      date: formatDay(row.valid_until),
                    }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            {row.total !== null && (
              <span className="text-body-sm-medium text-primary tabular-nums">{formatTotal(row, row.total)}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
