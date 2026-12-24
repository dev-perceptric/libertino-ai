/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Loader } from "@plane/blocks/skeleton";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";

export function PortalListLoader() {
  return (
    <Loader className="flex flex-col gap-3">
      {["1", "2", "3", "4"].map((key) => (
        <Loader.Item key={key} height="40px" width="100%" />
      ))}
    </Loader>
  );
}

export function PortalLoadError(props: { onRetry: () => void }) {
  const { onRetry } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <EmptyStateCompact
      assetKey="invalid-link"
      title={t("client_portal.common.load_failed")}
      description={t("client_portal.common.load_failed_description")}
      actions={[{ label: t("client_portal.common.retry"), variant: "secondary", onClick: onRetry }]}
      rootClassName="py-10"
    />
  );
}
