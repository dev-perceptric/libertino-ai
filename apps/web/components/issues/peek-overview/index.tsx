/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { lazy, Suspense } from "react";
import { observer } from "mobx-react";
import type { IWorkItemPeekOverview } from "@plane/types";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";

const PeekOverviewRoot = lazy(() => import("./root").then((module) => ({ default: module.IssuePeekOverview })));

/** The opened work item brings the text editor, which is bigger than most pages. It loads when the first one opens. */
export const IssuePeekOverview = observer(function IssuePeekOverview(props: IWorkItemPeekOverview) {
  const { peekIssue } = useIssueDetail();

  if (!peekIssue) return null;
  return (
    <Suspense fallback={null}>
      <PeekOverviewRoot {...props} />
    </Suspense>
  );
});
