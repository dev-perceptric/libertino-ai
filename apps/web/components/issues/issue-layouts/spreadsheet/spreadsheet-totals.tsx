/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { IIssueDisplayProperties } from "@plane/types";
// components
import { GroupHours } from "@/components/planned-hours/hours-text";

const CELL = "sticky bottom-0 z-10 h-11 border-t-[0.5px] border-subtle bg-layer-1 text-body-xs-medium";

/** The last row of the table: what the hours of all work items add up to, loaded or not. */
export const SpreadsheetTotals = observer(function SpreadsheetTotals(props: {
  /** The columns on screen, in order */
  columns: (keyof IIssueDisplayProperties)[];
}) {
  const { t } = useTranslation();
  return (
    <tbody>
      <tr>
        <th scope="row" className={`${CELL} left-0 z-11 border-r-[0.5px] px-page-x text-start text-secondary`}>
          {t("planned_hours.totals")}
        </th>
        {props.columns.map((column) => (
          <td key={column} className={`${CELL} min-w-36 border-r-[0.5px] px-page-x`}>
            {column === "hours" && <GroupHours className="text-body-xs-medium text-primary" />}
          </td>
        ))}
        {/* Under the button with the columns */}
        <td className={CELL} />
      </tr>
    </tbody>
  );
});
