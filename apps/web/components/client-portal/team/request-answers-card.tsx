/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
import { getFileURL } from "@plane/utils";
// hooks
import { useWorkItemClient } from "@/hooks/use-clients";
// local imports
import { RequestAnswers } from "../common/request-answers";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
};

/** What a client wrote in their request, above the team's own description. Shows nothing for other work. */
export const ClientRequestAnswersCard = observer(function ClientRequestAnswersCard(props: Props) {
  const { workspaceSlug, projectId, issueId } = props;
  // hooks
  const { data } = useWorkItemClient(workspaceSlug, projectId, issueId);
  const { t } = useTranslation();
  // derived values
  const item = data?.item;

  if (!item?.is_request) return null;

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-subtle bg-layer-2 p-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-body-sm-semibold text-primary">{item.request_type || t("client_portal.item.request")}</h2>
        <p className="text-caption-md-regular text-tertiary">
          {t("client_portal.work_item.sent_by", { name: item.requested_by, company: item.company_name })}
        </p>
      </div>
      <RequestAnswers answers={item.answers} getFileUrl={(url) => getFileURL(url) ?? ""} />
    </section>
  );
});
