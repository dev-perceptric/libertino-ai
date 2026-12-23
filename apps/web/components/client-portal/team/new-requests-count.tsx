/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
// hooks
import { useClients } from "@/hooks/use-clients";

/** How many client requests wait for an answer, next to "Clients" in the sidebar. */
export function NewRequestsCount(props: { workspaceSlug: string }) {
  const { data: clients } = useClients(props.workspaceSlug);
  const { t } = useTranslation();
  const count = clients?.reduce((sum, client) => sum + (client.archived_at ? 0 : client.new_requests), 0) ?? 0;

  if (count === 0) return null;

  return (
    <span className="ml-auto shrink-0" title={t("client_portal.clients.new_requests", { count })}>
      <Badge variant="warning" size="sm" label={String(count)} />
    </span>
  );
}
