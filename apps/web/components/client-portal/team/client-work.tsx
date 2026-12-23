/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { observer } from "mobx-react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Input, InputGroup } from "@makeplane/propel/components/input";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { HideOutline, ShowOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientCompany, TClientItems, TClientWorkItem, TIssue, TWorkItemClient } from "@plane/types";
import { EInboxIssueStatus } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { NotesButton } from "@/components/ai/notes-button";
import { ListItem } from "@/components/core/list";
import { DeclineIssueModal } from "@/components/inbox/modals/decline-issue-modal";
// hooks
import { useProject } from "@/hooks/store/use-project";
// services
import { ClientsService } from "@/services/client-portal";
import { InboxIssueService } from "@/services/inbox/inbox-issue.service";
import { IssueService } from "@/services/issue/issue.service";
// local imports
import { RequestAnswers } from "../common/request-answers";
import { ClientStatusBadge } from "../common/status-badge";
import { PortalListLoader, PortalLoadError } from "../portal/load-states";
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();
const inboxIssueService = new InboxIssueService();
const issueService = new IssueService();

type TRequest = TClientItems["requests"][number];

type Props = {
  workspaceSlug: string;
  client: TClientCompany;
};

const toIssue = (request: TRequest): Partial<TIssue> => ({
  id: request.issue_id,
  project_id: request.project_id,
  sequence_id: Number(request.key.split("-").at(-1)),
});

function NewRequestCard(props: {
  request: TRequest;
  isSaving: boolean;
  extra: ReactNode;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const { request, isSaving, extra, onAccept, onDecline } = props;
  // plane hooks
  const { t } = useTranslation();
  // The general form has optional questions, and a card reads better without the empty ones
  const answers = request.answers.filter((answer) => answer.value.length > 0);

  return (
    <article className="flex flex-col gap-4 rounded-lg border border-accent-strong bg-layer-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-body-sm-semibold break-words text-primary">{request.name}</h3>
        <Badge
          variant="warning"
          size="sm"
          label={t("client_portal.clients.new_from", { name: request.requested_by })}
        />
      </div>
      <RequestAnswers answers={answers} getFileUrl={(url) => getFileURL(url) ?? ""} />
      {request.can_answer && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("inbox_issue.actions.accept")}
            loading={isSaving}
            onClick={onAccept}
          />
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("inbox_issue.actions.decline")}
            disabled={isSaving}
            onClick={onDecline}
          />
          {extra}
        </div>
      )}
    </article>
  );
}

function ClientWorkItemRow(props: {
  workspaceSlug: string;
  item: TClientWorkItem;
  isShared: boolean;
  onToggle: () => void;
}) {
  const { workspaceSlug, item, isShared, onToggle } = props;
  // refs
  const rowRef = useRef<HTMLDivElement>(null);
  // plane hooks
  const { t } = useTranslation();
  const toggleLabel = isShared ? t("client_portal.clients.hide") : t("client_portal.clients.show");

  return (
    <ListItem
      parentRef={rowRef}
      title={item.name}
      itemLink={`/${workspaceSlug}/browse/${item.key}/`}
      prependTitleElement={<span className="text-caption-md-regular whitespace-nowrap text-tertiary">{item.key}</span>}
      className="!min-h-11 !flex-row !gap-3 !px-3 !py-0"
      actionItemContainerClassName="!w-auto !flex-nowrap"
      actionableItems={
        <>
          {item.is_request && (
            <span className="hidden sm:flex">
              <Badge variant="neutral" size="sm" label={t("client_portal.item.request")} />
            </span>
          )}
          <ClientStatusBadge status={item.status} audience="team" />
          {item.is_request ? (
            // The client wrote it, so there's nothing to hide. The gap keeps the badges in line.
            <span className="size-6" />
          ) : (
            <Tooltip label={toggleLabel}>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={`${toggleLabel}: ${item.name}`}
                icon={<Icon icon={isShared ? ShowOutline : HideOutline} />}
                onClick={onToggle}
              />
            </Tooltip>
          )}
        </>
      }
    />
  );
}

function RowGroup(props: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-subtle [&>div:last-child>div]:border-b-0">
      {props.children}
    </div>
  );
}

/** A client's new requests and their work, with what they see and what they don't. */
export const ClientWork = observer(function ClientWork(props: Props) {
  const { workspaceSlug, client } = props;
  // states
  const [savingId, setSavingId] = useState<string | undefined>();
  const [toDecline, setToDecline] = useState<TRequest | undefined>();
  const [newItemName, setNewItemName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  // store hooks
  const { joinedProjectIds, fetchProjectDetails } = useProject();
  // hooks
  const { data, error, mutate } = useSWR(`CLIENT_ITEMS_${client.id}`, () =>
    clientsService.clientItems(workspaceSlug, client.id)
  );
  const { mutate: mutateKey } = useSWRConfig();
  const { t } = useTranslation();
  // New work goes where this client's requests go, when the reader works there
  const projectId =
    client.request_project_id && joinedProjectIds.includes(client.request_project_id)
      ? client.request_project_id
      : undefined;

  const refresh = (item: TClientWorkItem, updated?: TWorkItemClient) => {
    void mutate();
    void mutateKey(`CLIENTS_${workspaceSlug}`);
    void mutateKey(`PROJECT_CLIENT_ITEMS_${item.project_id}`);
    void mutateKey(`WORK_ITEM_CLIENT_${item.issue_id}`, updated);
  };

  const answer = async (request: TRequest, status: EInboxIssueStatus) => {
    await inboxIssueService.update(workspaceSlug, request.project_id, request.issue_id, { status });
    refresh(request);
    // The sidebar counts what waits in each project
    void fetchProjectDetails(workspaceSlug, request.project_id).catch(() => {});
  };

  const handleAccept = async (request: TRequest) => {
    setSavingId(request.id);
    try {
      await answer(request, EInboxIssueStatus.ACCEPTED);
      setToast({
        type: "success",
        title: t("client_portal.clients.accepted_toast"),
        message: t("client_portal.clients.accepted_toast_message", { name: request.requested_by }),
      });
    } catch (e) {
      showErrorToast(t("client_portal.clients.not_accepted"), e, t("client_portal.common.try_again"));
    } finally {
      setSavingId(undefined);
    }
  };

  const handleToggle = async (item: TClientWorkItem, isShared: boolean) => {
    try {
      const updated = await clientsService.updateWorkItem(workspaceSlug, item.project_id, item.issue_id, {
        is_shared: isShared,
        company_id: client.id,
      });
      refresh(item, updated);
      setToast({
        type: "success",
        title: isShared
          ? t("client_portal.clients.shown_toast", { company: client.name })
          : t("client_portal.clients.hidden_toast", { company: client.name }),
        message: item.name,
      });
    } catch (e) {
      showErrorToast(t("client_portal.work_item.not_saved"), e, t("client_portal.common.try_again"));
    }
  };

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const name = newItemName.trim();
    if (!name || !projectId) return;
    setIsAdding(true);
    try {
      const issue = await issueService.createIssue(workspaceSlug, projectId, { name });
      setNewItemName("");
      // Already shared in most projects. This covers the ones where the team shares each work item.
      await clientsService.updateWorkItem(workspaceSlug, projectId, issue.id, {
        is_shared: true,
        company_id: client.id,
      });
    } catch (err) {
      showErrorToast(t("client_portal.clients.not_added"), err, t("client_portal.common.try_again"));
    } finally {
      setIsAdding(false);
      void mutate();
    }
  };

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;

  const isEmpty = data.requests.length === 0 && data.shared.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <DeclineIssueModal
        data={toDecline ? toIssue(toDecline) : {}}
        isOpen={Boolean(toDecline)}
        onClose={() => setToDecline(undefined)}
        onSubmit={async () => {
          if (!toDecline) return;
          try {
            await answer(toDecline, EInboxIssueStatus.DECLINED);
            setToDecline(undefined);
          } catch (e) {
            showErrorToast(t("client_portal.clients.not_declined"), e, t("client_portal.common.try_again"));
          }
        }}
      />
      {data.requests.map((request) => (
        <NewRequestCard
          key={request.id}
          request={request}
          isSaving={savingId === request.id}
          onAccept={() => void handleAccept(request)}
          onDecline={() => setToDecline(request)}
          extra={
            <NotesButton
              workspaceSlug={workspaceSlug}
              projectId={request.project_id}
              request={{ issueId: request.issue_id, clientId: client.id }}
              onAdded={() => refresh(request)}
            />
          }
        />
      ))}
      {data.shared.length > 0 && (
        <RowGroup>
          {data.shared.map((item) => (
            <ClientWorkItemRow
              key={item.id}
              workspaceSlug={workspaceSlug}
              item={item}
              isShared
              onToggle={() => void handleToggle(item, false)}
            />
          ))}
        </RowGroup>
      )}
      {isEmpty && (
        <EmptyStateCompact
          assetKey="work-item"
          title={t("client_portal.clients.items_empty_title")}
          description={t("client_portal.clients.items_empty_description")}
          rootClassName="rounded-lg border border-subtle py-8"
        />
      )}
      {projectId && (
        <form onSubmit={(e) => void handleAdd(e)} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <InputGroup size="lg">
              <Input
                size="lg"
                aria-label={t("client_portal.clients.add_item", { company: client.name })}
                placeholder={t("client_portal.clients.add_item", { company: client.name })}
                maxLength={255}
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
              />
            </InputGroup>
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("common.add")}
            loading={isAdding}
            disabled={!newItemName.trim()}
          />
        </form>
      )}
      {data.hidden_count > 0 && (
        <Collapsible hug trigger={t("client_portal.clients.hidden", { count: data.hidden_count })}>
          <div className="flex flex-col gap-2 pt-2">
            <RowGroup>
              {data.hidden.map((item) => (
                <ClientWorkItemRow
                  key={item.id}
                  workspaceSlug={workspaceSlug}
                  item={item}
                  isShared={false}
                  onToggle={() => void handleToggle(item, true)}
                />
              ))}
            </RowGroup>
            {data.hidden_count > data.hidden.length && (
              <p className="text-caption-md-regular text-tertiary">
                {t("client_portal.clients.hidden_more", { count: data.hidden.length })}
              </p>
            )}
          </div>
        </Collapsible>
      )}
    </div>
  );
});
