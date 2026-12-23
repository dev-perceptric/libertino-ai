/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";

/** One part of a page that didn't load, while the rest of the page is fine. */
export function LoadErrorRow(props: { title: string; onRetry: () => void }) {
  const { title, onRetry } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-subtle px-4 py-3">
      <p role="alert" className="text-body-xs-regular text-secondary">
        {title}
      </p>
      <Button variant="secondary" size="sm" stretch="auto" label={t("client_portal.common.retry")} onClick={onRetry} />
    </div>
  );
}
