/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TDeletedItem, TDeletedKind, TModuleKey, TRecordSearchKey } from "@plane/types";
import { DELETED_KINDS } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { RECORD_KINDS } from "@/components/common/record-kinds";
import { useShowProblem } from "@/components/invoices/helper";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useModules } from "@/hooks/use-modules";
import { usePagedList } from "@/hooks/use-paged-list";
// services
import { DeletedItemsService } from "@/services/deleted-items.service";
import { ProposalService } from "@/services/proposal.service";

const deletedItemsService = new DeletedItemsService();
const proposalService = new ProposalService();

const ALL = "all";
const PAGE = 50;

const MODULES: Record<TDeletedKind, TModuleKey> = {
  client: "clients",
  client_contact: "clients",
  deal: "sales",
  proposal: "sales",
  budget: "budgets",
  expense: "budgets",
  booking: "planning",
};

const getKind = (type: TDeletedKind) => {
  const key: TRecordSearchKey = type === "client_contact" ? "contact" : type;
  return RECORD_KINDS[key];
};

/** What this person can bring back, the newest first. */
export const DeletedItemsPage = observer(function DeletedItemsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [picked, setPicked] = useState<TDeletedKind | undefined>();
  const [asking, setAsking] = useState<TDeletedItem | undefined>();
  // They stay busy after it worked, until the new list is here without them
  const [busy, setBusy] = useState<string[]>([]);
  // hooks
  const router = useAppRouter();
  const { isOn, isLoaded } = useModules(workspaceSlug);
  const { t, currentLocale } = useTranslation();
  const showProblem = useShowProblem();
  // derived values
  const kinds = DELETED_KINDS.filter((kind) => isOn(MODULES[kind]));
  const locale = getIntlLocale(currentLocale);
  const { list, error, isLoadingMore, loadMore, reload } = usePagedList(
    `DELETED_ITEMS_${workspaceSlug}_${picked ?? ALL}`,
    (offset, limit) => deletedItemsService.list(workspaceSlug, { type: picked, offset, limit }),
    { pageSize: PAGE }
  );

  const formatDate = (moment: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(moment));

  const getPath = async ({ record_type: type, record_id: id }: TDeletedItem) => {
    // The page of a proposal is under its deal
    const proposal =
      type === "proposal" ? await proposalService.proposal(workspaceSlug, id).catch(() => undefined) : undefined;
    return `/${workspaceSlug}/${getKind(type).path({ id, deal_id: proposal?.deal_id })}`;
  };

  const restore = async (item: TDeletedItem) => {
    setBusy((ids) => [...ids, item.id]);
    try {
      const { left_out: leftOut } = await deletedItemsService.restore(workspaceSlug, item.id);
      const path = await getPath(item);
      setToast({
        type: "success",
        title: t("deleted_items.restored", { name: item.name }),
        message: leftOut ? t("deleted_items.left_out", { count: leftOut }) : undefined,
        actionItems: [{ label: t("deleted_items.open"), onClick: () => router.push(path) }],
      });
    } catch (problem) {
      setBusy((ids) => ids.filter((id) => id !== item.id));
      showProblem(problem, t("deleted_items.failed", { name: item.name }));
    }
    setAsking(undefined);
    reload();
  };

  const renderItem = (item: TDeletedItem) => {
    const { icon: KindIcon, label } = getKind(item.record_type);
    const date = formatDate(item.deleted_at);
    return (
      <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
        <div className="flex min-w-48 flex-1 items-start gap-3">
          <KindIcon className="mt-0.5 size-4 shrink-0 text-tertiary" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-body-sm-medium break-words text-primary">{item.name}</span>
            <span className="text-body-xs-regular break-words text-secondary">
              {[t(label), item.detail].filter(Boolean).join(" · ")}
            </span>
            <span className="text-body-xs-regular text-tertiary">
              {item.deleted_by
                ? t("deleted_items.deleted_by", { name: item.deleted_by.name, date })
                : t("deleted_items.deleted_on", { date })}
            </span>
            <span className="text-body-xs-regular text-tertiary">
              {t("deleted_items.until", { date: formatDate(item.until) })}
            </span>
          </div>
        </div>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("deleted_items.restore")}
          aria-label={t("deleted_items.restore_name", { name: item.name })}
          loading={busy.includes(item.id)}
          onClick={() => (item.people.length ? setAsking(item) : void restore(item))}
        />
      </li>
    );
  };

  const renderList = () => {
    if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
    if (!list.results.length)
      return picked ? (
        <p className="text-body-sm-regular text-tertiary">{t("deleted_items.none_of_kind")}</p>
      ) : (
        <EmptyStateCompact
          assetKey="archive"
          title={t("deleted_items.empty.title")}
          description={t("deleted_items.empty.description")}
          rootClassName="py-10"
        />
      );
    return (
      <>
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {list.results.map(renderItem)}
        </ul>
        {list.results.length < list.total && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isLoadingMore}
              onClick={loadMore}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="deleted-items" description={t("deleted_items.description")}>
      {isLoaded && kinds.length > 0 && (Boolean(list?.total) || picked) && (
        <SelectField
          width="fit"
          size="md"
          aria-label={t("deleted_items.kind")}
          options={[
            { value: ALL, label: t("deleted_items.all_kinds") },
            ...kinds.map((kind) => ({ value: kind, label: t(getKind(kind).label) })),
          ]}
          value={picked ?? ALL}
          onValueChange={(value) => setPicked(kinds.find((kind) => kind === value))}
        />
      )}
      {renderList()}
      <ConfirmDialog
        isOpen={Boolean(asking)}
        variant="primary"
        title={t("deleted_items.ask.title", { name: asking?.name ?? "" })}
        content={t("deleted_items.ask.description", {
          people: new Intl.ListFormat(locale).format(asking?.people ?? []),
        })}
        primaryButtonText={{ loading: t("deleted_items.restoring"), default: t("deleted_items.restore") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={Boolean(asking && busy.includes(asking.id))}
        handleClose={() => setAsking(undefined)}
        handleSubmit={() => (asking ? restore(asking) : undefined)}
      />
    </WorkspaceSettingsPageFrame>
  );
});
