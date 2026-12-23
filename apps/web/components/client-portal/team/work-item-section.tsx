/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { orderBy } from "lodash-es";
import { observer } from "mobx-react";
import { useSWRConfig } from "swr";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Switch } from "@makeplane/propel/components/switch";
import { BuildingOutline, StateOutline, ShowOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TWorkItemClient } from "@plane/types";
import { calculateTimeAgo, cn, getFileURL } from "@plane/utils";
// components
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { IssueDetailSidebarGroup } from "@/components/issues/issue-detail/sidebar-group";
// hooks
import { useWorkItemClient } from "@/hooks/use-clients";
import { useModules } from "@/hooks/use-modules";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { ReviewVersionAnswer, ReviewVersionContent } from "../common/review-version";
import { ClientStatusBadge } from "../common/status-badge";
import { showErrorToast } from "./helper";
import { SendReviewWizard } from "./send-review-wizard";

const clientsService = new ClientsService();

const getFileUrl = (url: string) => getFileURL(url) ?? "";

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  disabled: boolean;
};

/** Share a work item with a client and send them versions to approve. Hidden in projects without a client. */
export const WorkItemClientSection = observer(function WorkItemClientSection(props: Props) {
  const { workspaceSlug, projectId, issueId, disabled } = props;
  // states
  const [isReviewWizardOpen, setIsReviewWizardOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pickedCompanyId, setPickedCompanyId] = useState<string | undefined>();
  // hooks
  const { data, mutate } = useWorkItemClient(workspaceSlug, projectId, issueId);
  // With Clients turned off, what's shared can only be taken back
  const { isOn } = useModules(workspaceSlug);
  const { mutate: mutateKey } = useSWRConfig();
  const { t } = useTranslation();

  if (!data) return null;

  const { companies, is_shared: isShared, item } = data;
  if (companies.length === 0 && !item) return null;

  const rounds = item?.rounds ?? [];
  const openRound = rounds.find((round) => !round.decision);
  const answeredRounds = orderBy(
    rounds.filter((round) => round.decision),
    "version",
    "desc"
  );
  const companyId = item?.company_id ?? pickedCompanyId ?? companies[0]?.id;
  // The client can leave the project after work was shared with them
  const options = companies.some((company) => company.id === item?.company_id)
    ? companies
    : [...companies, ...(item ? [{ id: item.company_id, name: item.company_name }] : [])];
  const companyName = options.find((company) => company.id === companyId)?.name ?? "";

  const update = (updated: TWorkItemClient) => {
    void mutate(updated, { revalidate: false });
    void mutateKey(`PROJECT_CLIENT_ITEMS_${projectId}`);
  };

  const run = async (request: () => Promise<TWorkItemClient>) => {
    setIsSaving(true);
    try {
      update(await request());
    } catch (error) {
      showErrorToast(t("client_portal.work_item.not_saved"), error, t("client_portal.common.try_again"));
      void mutate();
    } finally {
      setIsSaving(false);
    }
  };

  const share = (is_shared: boolean, company_id = companyId) =>
    run(() => clientsService.updateWorkItem(workspaceSlug, projectId, issueId, { is_shared, company_id }));

  return (
    <>
      <IssueDetailSidebarGroup label={t("client_portal.work_item.title")}>
        {options.length > 1 && isOn("clients") && (
          <SidebarPropertyListItem icon={BuildingOutline} label={t("client_portal.clients.client")}>
            <SelectField
              size="md"
              aria-label={t("client_portal.clients.client")}
              options={options.map((company) => ({ value: company.id, label: company.name }))}
              value={companyId}
              disabled={disabled || isSaving || Boolean(item?.is_request) || rounds.length > 0}
              onValueChange={(value) => {
                if (!value) return;
                setPickedCompanyId(value);
                if (isShared) void share(true, value);
              }}
            />
          </SidebarPropertyListItem>
        )}
        <SidebarPropertyListItem icon={ShowOutline} label={t("client_portal.work_item.shared_with")}>
          <div className="flex min-w-0 items-center gap-2">
            {!item?.is_request && (
              <Switch
                size="sm"
                aria-label={t("client_portal.work_item.share_with", { company: companyName })}
                checked={isShared}
                disabled={disabled || isSaving}
                onCheckedChange={(checked) => void share(checked)}
              />
            )}
            <span className={cn("truncate text-body-xs-regular", isShared ? "text-primary" : "text-placeholder")}>
              {companyName}
            </span>
          </div>
        </SidebarPropertyListItem>
        {item && isShared && (
          <>
            <SidebarPropertyListItem icon={StateOutline} label={t("client_portal.work_item.they_see")}>
              <ClientStatusBadge status={item.status} audience="team" />
            </SidebarPropertyListItem>
            {openRound ? (
              <div className="flex flex-col gap-3 rounded-lg border border-subtle p-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-body-xs-medium text-primary">
                    {t("client_portal.review.version", { version: openRound.version })}
                  </span>
                  <span className="text-caption-md-regular text-tertiary">
                    {t("client_portal.review.waiting", {
                      name: openRound.sent_by,
                      time: calculateTimeAgo(openRound.sent_at),
                    })}
                  </span>
                </div>
                {!item.has_approver && (
                  <Banner
                    placement="inline"
                    size="sm"
                    variant="warning"
                    description={t("documents.review.no_approver", { company: item.company_name })}
                  />
                )}
                <ReviewVersionContent round={openRound} getFileUrl={getFileUrl} />
                {!disabled && (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      stretch="auto"
                      label={t("client_portal.review.take_back")}
                      loading={isSaving}
                      onClick={() =>
                        void run(() => clientsService.takeBackReview(workspaceSlug, projectId, issueId, openRound.id))
                      }
                    />
                  </div>
                )}
              </div>
            ) : (
              !disabled &&
              !item.is_waiting &&
              isOn("clients") && (
                <div>
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    label={t("client_portal.review.send")}
                    onClick={() => setIsReviewWizardOpen(true)}
                  />
                </div>
              )
            )}
            {answeredRounds.map((round) => (
              <ReviewVersionAnswer key={round.id} round={round} getFileUrl={getFileUrl} />
            ))}
          </>
        )}
      </IssueDetailSidebarGroup>
      {item && (
        <SendReviewWizard
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          issueId={issueId}
          companyName={item.company_name}
          hasApprover={item.has_approver}
          version={(rounds.at(-1)?.version ?? 0) + 1}
          isOpen={isReviewWizardOpen}
          onClose={() => setIsReviewWizardOpen(false)}
          onSent={update}
        />
      )}
    </>
  );
});
