/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TClientReportSettings } from "@plane/types";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUser } from "@/hooks/store/user";
import { clientReportsService, useClientReports, useClientReportSettings } from "@/hooks/use-client-reports";
// local imports
import { MakeReportDialog } from "./make-dialog";
import { ClientReportTable } from "./report-table";

type TChange = Partial<Pick<TClientReportSettings, "makes_drafts" | "person_id">>;

/** Whether a draft makes itself each month, and who hears about it. Only admins get here. */
function MonthlyDraft(props: { workspaceSlug: string; clientId: string }) {
  const { workspaceSlug, clientId } = props;
  // states
  const [wanted, setWanted] = useState<TChange>();
  // hooks
  const { t } = useTranslation();
  const { data: currentUser } = useUser();
  const { data: saved, mutate } = useClientReportSettings(workspaceSlug, clientId);
  if (!saved) return null;
  // derived values
  const settings = { ...saved, ...wanted };
  const person = settings.people.find(({ id }) => id === settings.person_id);

  const save = async (change: TChange) => {
    setWanted(change);
    try {
      await mutate(clientReportsService.saveSettings(workspaceSlug, clientId, change), { revalidate: false });
    } catch (error) {
      showTimeError(t("client_reports.monthly.failed"), error, t("client_portal.common.try_again"));
    }
    setWanted(undefined);
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-subtle p-4">
      <div className="-mx-2">
        <SwitchField
          switchSize="md"
          size="lg"
          label={t("client_reports.monthly.label")}
          description={
            person && person.id !== currentUser?.id
              ? t("client_reports.monthly.about_other", { name: person.name })
              : t("client_reports.monthly.about")
          }
          checked={settings.makes_drafts}
          // Whoever turns it on hears about it, until someone else is picked
          onCheckedChange={(makes_drafts) =>
            void save({ makes_drafts, ...(makes_drafts && !person && { person_id: currentUser?.id }) })
          }
        />
      </div>
      {settings.makes_drafts && (
        <div className="max-w-xs">
          <SelectField
            size="md"
            label={t("client_reports.monthly.person")}
            options={settings.people.map(({ id, name }) => ({ value: id, label: name }))}
            value={person?.id ?? null}
            placeholder={t("client_reports.monthly.pick_person")}
            onValueChange={(person_id) => person_id && void save({ person_id })}
          />
        </div>
      )}
    </div>
  );
}

type Props = {
  workspaceSlug: string;
  clientId: string;
  isAdmin: boolean;
  isMaking: boolean;
  onMake: (isOpen: boolean) => void;
};

/** The reports of one client, on their page. */
export function ClientReportsTab(props: Props) {
  const { workspaceSlug, clientId, isAdmin, isMaking, onMake } = props;
  // states
  const [pages, setPages] = useState(1);
  // hooks
  const { t } = useTranslation();
  const { data: list, error, mutate, isValidating } = useClientReports(workspaceSlug, { client: clientId }, pages);
  // derived values
  const canMake = Boolean(list?.can_make.some(({ client_id: id }) => id === clientId));

  const renderList = () => {
    if (!list)
      return error ? (
        <LoadErrorRow title={t("client_reports.list.failed")} onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      );
    if (list.total === 0)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("client_reports.list.empty")}
          description={canMake ? t("client_reports.list.empty_client") : undefined}
          rootClassName="rounded-lg border border-subtle py-8"
        />
      );
    return (
      <ClientReportTable
        workspaceSlug={workspaceSlug}
        reports={list.results}
        total={list.total}
        hasClient={false}
        isLoadingMore={isValidating}
        onLoadMore={() => setPages(pages + 1)}
      />
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-body-xs-regular text-tertiary">{t("client_reports.about")}</p>
        {canMake && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("client_reports.make.action")}
            onClick={() => onMake(true)}
          />
        )}
      </div>
      {renderList()}
      {isAdmin && canMake && <MonthlyDraft workspaceSlug={workspaceSlug} clientId={clientId} />}
      <MakeReportDialog
        workspaceSlug={workspaceSlug}
        clients={list?.can_make ?? []}
        clientId={clientId}
        isOpen={isMaking && canMake}
        onClose={() => onMake(false)}
      />
    </div>
  );
}
