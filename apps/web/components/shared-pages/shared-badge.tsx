/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Icon } from "@makeplane/propel/components/icon";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { ShareOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";

/** Reminds the team that a client reads along. */
export function SharedPageBadge(props: { clients: string[] | undefined }) {
  const { clients } = props;
  // hooks
  const { t } = useTranslation();

  if (!clients?.length) return null;

  return (
    <Tooltip label={clients.join(", ")} layout="stacked">
      <span className="flex max-w-48 min-w-0">
        <Badge
          variant="brand"
          size="sm"
          startIcon={<Icon icon={ShareOutline} />}
          label={t("shared_pages.badge", { count: clients.length, client: clients[0] })}
        />
      </span>
    </Tooltip>
  );
}
