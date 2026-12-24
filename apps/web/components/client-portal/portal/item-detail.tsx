/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { orderBy } from "lodash-es";
import { useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import {
  BuildingOutline,
  CalendarOutline,
  ClockOutline,
  CreatedAtOutline,
  EditOutline,
  RequestOutline,
  StateOutline,
  UserOutline,
  WorkItemsOutline,
} from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPortalItemDetail } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// components
import { SidebarPropertyListItem } from "@/components/common/layout/sidebar/property-list-item";
import { PageHead } from "@/components/core/page-title";
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import { ClientFilePicker } from "../common/file-picker";
import { ClientFileRow } from "../common/file-row";
import { RequestAnswers } from "../common/request-answers";
import { ReviewVersionAnswer } from "../common/review-version";
import { ClientStatusBadge } from "../common/status-badge";
import { PortalComments } from "./comments";
import { portalService, usePortal, usePortalItem } from "./context";
import { PortalHeader } from "./header";
import { PortalListLoader } from "./load-states";
import { getDraftAnswers, PortalRequestForm } from "./request-form";
import { PortalReviewCard } from "./review-card";

function PortalItemProperties(props: { item: TPortalItemDetail }) {
  const { item } = props;
  // hooks
  const { portal, isTheirsToAnswer } = usePortal();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const rows = [
    { key: "type", icon: RequestOutline, label: t("client_portal.item.type"), value: item.request_type },
    {
      key: "company",
      icon: BuildingOutline,
      label: t("client_portal.item.company"),
      value: portal.companies.length > 1 ? item.company_name : null,
    },
    { key: "by", icon: UserOutline, label: t("client_portal.item.requested_by"), value: item.requested_by },
    {
      key: "created",
      icon: CreatedAtOutline,
      label: t("client_portal.item.added"),
      value: renderFormattedDate(item.created_at),
    },
    {
      key: "due",
      icon: CalendarOutline,
      label: t("client_portal.item.due_date"),
      value: item.due_date ? renderFormattedDate(item.due_date) : null,
    },
    {
      key: "planned",
      icon: ClockOutline,
      label: t("budget_actions.client.planned"),
      value: item.planned_minutes ? formatDuration(item.planned_minutes) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <h2 className="pb-2 text-body-sm-semibold text-primary">{t("client_portal.item.details")}</h2>
      <SidebarPropertyListItem icon={StateOutline} label={t("client_portal.item.status")}>
        <ClientStatusBadge status={item.status} audience="client" isForOthers={!isTheirsToAnswer(item)} />
      </SidebarPropertyListItem>
      {rows.map(
        ({ key, icon, label, value }) =>
          value && (
            <SidebarPropertyListItem key={key} icon={icon} label={label}>
              <span className="text-body-xs-regular break-words text-primary">{value}</span>
            </SidebarPropertyListItem>
          )
      )}
    </div>
  );
}

export function PortalItemDetail(props: { itemId: string }) {
  const { itemId } = props;
  // states
  const [isEditing, setIsEditing] = useState(false);
  // hooks
  const { slug, portal, preview, getPath, getFileUrl, isTheirsToAnswer } = usePortal();
  const { data: item, error, mutate } = usePortalItem(itemId);
  const { mutate: mutateKey } = useSWRConfig();
  const { t } = useTranslation();

  const handleChange = (updated?: TPortalItemDetail) => {
    void mutate(updated, { revalidate: !updated });
    void mutateKey(`PORTAL_ITEMS_${slug}_`);
    void mutateKey(`PORTAL_FILES_${slug}_`);
  };

  const header = (
    <PortalHeader
      icon={<WorkItemsOutline className="size-4 text-tertiary" />}
      label={t("client_portal.requests.title")}
      href={getPath("requests")}
      current={item?.key}
      action={
        item?.can_edit && !preview && !isEditing ? (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={EditOutline} />}
            label={t("client_portal.request.edit")}
            onClick={() => setIsEditing(true)}
          />
        ) : undefined
      }
    />
  );

  if (!item)
    return (
      <>
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto px-page-x py-8">
          <div className="mx-auto w-full max-w-[750px]">
            {error ? (
              <EmptyStateCompact
                assetKey="work-item"
                title={t("client_portal.item.not_found_title")}
                description={t("client_portal.item.not_found_description")}
                rootClassName="py-10"
              />
            ) : (
              <PortalListLoader />
            )}
          </div>
        </div>
      </>
    );

  const openRound = item.is_closed ? undefined : item.rounds.find((round) => !round.decision);
  const answeredRounds = orderBy(
    item.rounds.filter((round) => round.decision || item.is_closed),
    "version",
    "desc"
  );
  // Files from the form already show next to their question
  const answerFileIds = new Set(
    item.answers.flatMap((answer) => (typeof answer.value === "string" ? [] : answer.value.map((file) => file.id)))
  );
  const extraFiles = item.files.filter((file) => !answerFileIds.has(file.id));
  const canAddFiles = !preview && item.status !== "closed" && !item.is_closed;

  return (
    <>
      <PageHead title={`${item.key} ${item.name}`} />
      {header}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <div className="min-w-0 flex-1 px-page-x py-8 md:overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[750px] flex-col gap-8">
            {isEditing ? (
              <PortalRequestForm
                requestType={{ questions: item.answers }}
                initialName={item.name}
                initialAnswers={getDraftAnswers(item)}
                submitLabel={t("client_portal.common.save")}
                onCancel={() => setIsEditing(false)}
                onSubmit={async (data) => {
                  handleChange(await portalService.updateRequest(slug, item.id, data));
                  setIsEditing(false);
                  setToast({ type: "success", title: t("client_portal.request.saved") });
                }}
              />
            ) : (
              <>
                <div className="flex flex-col items-start gap-3">
                  <h1 className="max-w-full text-h3-semibold break-words text-primary">{item.name}</h1>
                  {/* On phones the details come after everything else, so the status shows here too */}
                  <span className="md:hidden">
                    <ClientStatusBadge status={item.status} audience="client" isForOthers={!isTheirsToAnswer(item)} />
                  </span>
                </div>
                {item.is_closed && (
                  <Banner placement="inline" variant="neutral" description={t("client_portal.item.project_closed")} />
                )}
                {item.status === "closed" && !(item.is_closed && !item.decline_reason) && (
                  <Banner
                    placement="inline"
                    variant="neutral"
                    title={t("client_portal.item.closed_title", { portal: portal.name })}
                    description={
                      <span className="break-words whitespace-pre-wrap">
                        {item.decline_reason || t("client_portal.item.closed_description")}
                      </span>
                    }
                  />
                )}
                {item.can_edit && (
                  <Banner
                    placement="inline"
                    variant="info"
                    title={t("client_portal.item.received_title", { portal: portal.name })}
                    description={t("client_portal.item.received_description")}
                  />
                )}
                {openRound && (
                  <PortalReviewCard key={openRound.id} item={item} round={openRound} onAnswered={handleChange} />
                )}
                {item.answers.length > 0 && <RequestAnswers answers={item.answers} getFileUrl={getFileUrl} />}
                {answeredRounds.length > 0 && (
                  <section className="flex flex-col gap-3">
                    <h2 className="text-body-sm-semibold text-primary">{t("client_portal.review.versions")}</h2>
                    {answeredRounds.map((round) => (
                      <ReviewVersionAnswer key={round.id} round={round} getFileUrl={getFileUrl} />
                    ))}
                  </section>
                )}
                {(extraFiles.length > 0 || canAddFiles) && (
                  <section className="flex flex-col gap-3">
                    <h2 className="text-body-sm-semibold text-primary">{t("client_portal.files.yours")}</h2>
                    {extraFiles.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        {extraFiles.map((file) => (
                          <ClientFileRow key={file.id} file={file} href={getFileUrl(file.url)} />
                        ))}
                      </div>
                    )}
                    {canAddFiles && (
                      <ClientFilePicker
                        value={[]}
                        // The file belongs to the request as soon as it's uploaded, so show it from there
                        onChange={() => handleChange()}
                        uploadFile={(file) => portalService.uploadFile(slug, file, item.id)}
                        fileSizeLimit={portal.file_size_limit}
                      />
                    )}
                  </section>
                )}
                <PortalComments
                  itemId={item.id}
                  comments={item.comments}
                  isReadOnly={item.is_closed}
                  onCommented={(comment) => handleChange({ ...item, comments: [...item.comments, comment] })}
                />
              </>
            )}
          </div>
        </div>
        <aside className="w-full shrink-0 border-t border-subtle px-page-x py-6 md:w-80 md:overflow-y-auto md:border-t-0 md:border-l md:px-6">
          <PortalItemProperties item={item} />
        </aside>
      </div>
    </>
  );
}
