/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { Row } from "@plane/blocks/layout";
import type { TIssue } from "@plane/types";
// components
import { useHoursText } from "@/components/planned-hours/hours-text";
// hooks
import { useIssuesStore } from "@/hooks/use-issue-layout-store";

const CELL =
  "flex h-11 w-full items-center gap-1.5 border-b-[0.5px] border-subtle py-1 group-[.selected-issue-row]:bg-accent-primary/5";

/** Worked and planned hours of a work item, with its sub-items. */
export const SpreadsheetHoursColumn = observer(function SpreadsheetHoursColumn(props: { issue: TIssue }) {
  const {
    issues: { hours },
  } = useIssuesStore();
  const getHoursText = useHoursText();
  const sum = hours.of(props.issue.id);
  const { text, label, isOver } = sum ? getHoursText(sum) : {};
  return (
    <Row className={CELL}>
      {isOver && <WarningTriangleOutline aria-hidden="true" className="size-3.5 shrink-0 text-danger-primary" />}
      <span aria-hidden="true" className="tabular-nums">
        {text}
      </span>
      <span className="sr-only">{label}</span>
    </Row>
  );
});

/** The budget line the time on a work item lands on. */
export const SpreadsheetBudgetLineColumn = observer(function SpreadsheetBudgetLineColumn(props: { issue: TIssue }) {
  const {
    issues: { hours },
  } = useIssuesStore();
  const name = hours.lineOf(props.issue.id);
  return (
    <Row className={CELL}>
      <span className="max-w-60 truncate" title={name}>
        {name}
      </span>
    </Row>
  );
});
