/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";

/** What to do with the rows someone picked. It stays in sight above the list. */
export function PickedBar(props: { count: number; children: ReactNode; onClear: () => void }) {
  const { count, children, onClear } = props;
  const { t } = useTranslation();
  if (!count) return null;
  return (
    <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-subtle bg-surface-1 py-2 pr-2 pl-4 shadow-raised-200">
      <span role="status" className="me-auto text-body-sm-medium text-primary">
        {t("expenses.picked", { count })}
      </span>
      <span className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="md" stretch="auto" label={t("budgets.cancel")} onClick={onClear} />
        {children}
      </span>
    </div>
  );
}
