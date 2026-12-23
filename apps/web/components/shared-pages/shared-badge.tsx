/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { Badge, BadgeLabel } from "@makeplane/propel/elements/badge";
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
      <span className="flex shrink-0">
        <Badge variant="brand" size="sm">
          <Icon icon={ShareOutline} />
          {/* A client's name can be long, and the badge itself never gets shorter */}
          <BadgeLabel render={<span className="max-w-32 truncate md:max-w-44" />}>
            {t("shared_pages.badge", { count: clients.length, client: clients[0] })}
          </BadgeLabel>
        </Badge>
      </span>
    </Tooltip>
  );
}
