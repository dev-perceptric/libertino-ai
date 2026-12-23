/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TBudgetTime } from "@plane/types";
// components
import { PortalLoadError } from "@/components/client-portal/portal/load-states";

type Props = {
  list: TBudgetTime;
  error: unknown;
  isLoading: boolean;
  onMore: () => void;
  onRetry: () => void;
};

/** Under a list of entries: a button for the next ones, or a way to try again when they didn't load. */
export function MoreEntries(props: Props) {
  const { list, error, isLoading, onMore, onRetry } = props;
  // hooks
  const { t } = useTranslation();

  if (error && !isLoading) return <PortalLoadError onRetry={onRetry} />;
  if (list.entries.length >= list.total) return null;
  return (
    <span className="self-center">
      <Button
        variant="secondary"
        size="md"
        stretch="auto"
        label={t("time.report.show_more")}
        loading={isLoading}
        onClick={onMore}
      />
    </span>
  );
}
