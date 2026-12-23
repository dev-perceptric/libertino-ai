/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import { useParams } from "next/navigation";
// local imports
import type { TShownRow } from "./helper";

/** What a row is for: its project, the work item or note, and the line it goes on. */
export function RowName(props: { row: TShownRow; name: string }) {
  const { row, name } = props;
  // router
  const { workspaceSlug } = useParams();
  // derived values
  // Its key comes first: "WEB-3 Homepage"
  const [itemKey] = row.work_item.split(" ");

  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-caption-md-regular text-tertiary">{row.project_name}</span>
      {row.issue_id && row.canOpen ? (
        <Link
          href={`/${workspaceSlug}/browse/${itemKey}/`}
          // Tab goes through the hours. The mouse and the list of links still get here
          tabIndex={-1}
          className="truncate text-body-xs-medium text-primary hover:underline"
          title={name}
        >
          {name}
        </Link>
      ) : (
        <span className="truncate text-body-xs-medium text-primary" title={name}>
          {name}
        </span>
      )}
      {row.line_name && <span className="truncate text-caption-md-regular text-tertiary">{row.line_name}</span>}
    </span>
  );
}
