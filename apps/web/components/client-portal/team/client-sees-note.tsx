/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { ShowOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// hooks
import { useProjectAudience, useWorkItemClient } from "@/hooks/use-clients";

type Props = {
  workspaceSlug: string;
  projectId: string | null | undefined;
  parentId: string | null | undefined;
};

/** Says that a client will see the new work item, before someone writes a title that was meant for the team. */
export const ClientSeesNote = observer(function ClientSeesNote(props: Props) {
  const { workspaceSlug, projectId, parentId } = props;
  // hooks
  const client = useProjectAudience(workspaceSlug, projectId);
  const { data: parent } = useWorkItemClient(
    workspaceSlug,
    projectId ?? "",
    client ? (parentId ?? undefined) : undefined
  );
  const { t } = useTranslation();

  // A sub-item follows its parent
  if (!client || (parentId && !parent?.is_shared)) return null;

  return (
    <p className="flex items-center gap-1.5 text-caption-md-regular text-tertiary">
      <ShowOutline className="size-3.5 shrink-0" />
      {t("client_portal.clients.create_note", { company: client.name })}
    </p>
  );
});
