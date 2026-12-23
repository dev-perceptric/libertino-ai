/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
import type { IWorkspaceIssueSearchResult } from "@plane/types";
// hooks
import { useReloadTime, useWorkItemTime } from "@/hooks/use-time-tracking";
import useDebounce from "@/hooks/use-debounce";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
import { WorkspaceService } from "@/services/workspace.service";
// local imports
import { today } from "./helper";
import { TimeFormDialog } from "./time-form-dialog";

const timeTrackingService = new TimeTrackingService();
const workspaceService = new WorkspaceService();

const getId = (item: IWorkspaceIssueSearchResult) => item.id;
const getLabel = (item: IWorkspaceIssueSearchResult) => `${item.project__identifier}-${item.sequence_id} ${item.name}`;

/** Log time from the Time page, where no work item is open yet. */
export const LogTimeDialog = observer(function LogTimeDialog(props: {
  workspaceSlug: string;
  isOpen: boolean;
  onClose: () => void;
}) {
  const { workspaceSlug, isOpen, onClose } = props;
  // states
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<IWorkspaceIssueSearchResult[]>([]);
  const [picked, setPicked] = useState<IWorkspaceIssueSearchResult | null>(null);
  const [error, setError] = useState<string | undefined>();
  // hooks
  const query = useDebounce(search, 300);
  const reloadTime = useReloadTime();
  const { t } = useTranslation();
  const { data: workItemTime } = useWorkItemTime(workspaceSlug, picked?.project_id ?? "", picked?.id ?? "");

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    workspaceService
      .searchWorkspace(workspaceSlug, { search: query, workspace_search: true })
      .then((response) => {
        if (isCurrent) setResults(response.results.issue);
        return undefined;
      })
      .catch(() => {
        if (isCurrent) setResults([]);
      });
    return () => {
      isCurrent = false;
    };
  }, [isOpen, query, workspaceSlug]);

  const close = () => {
    onClose();
    setPicked(null);
    setSearch("");
    setError(undefined);
  };

  return (
    <TimeFormDialog
      isOpen={isOpen}
      title={t("time.form.log")}
      clientName={(picked && workItemTime?.client_name) || null}
      initial={{ minutes: 0, date: today(), note: "", is_billable: true }}
      place={picked ? { workspaceSlug, projectId: picked.project_id, issueId: picked.id } : undefined}
      onClose={close}
      onSave={async (payload) => {
        if (!picked) {
          setError(t("time.form.work_item_required"));
          return false;
        }
        await timeTrackingService.logTime(workspaceSlug, picked.project_id, picked.id, payload);
        void reloadTime();
        return true;
      }}
    >
      <ComboboxField<string, IWorkspaceIssueSearchResult>
        size="lg"
        label={t("time.form.work_item")}
        placeholder={t("time.form.work_item_placeholder")}
        searchLabel={t("time.form.work_item_search")}
        empty={t("time.form.work_item_empty")}
        items={picked && !results.some((item) => item.id === picked.id) ? [picked, ...results] : results}
        filteredItems={results}
        getItemValue={getId}
        getItemLabel={getLabel}
        onInputValueChange={(value, details) => {
          // Closing the list clears its search too, which must not start a new one
          if (details.reason === "input-change") setSearch(value);
        }}
        value={picked?.id ?? null}
        onValueChange={(id) => {
          setPicked(results.find((item) => item.id === id) ?? null);
          setError(undefined);
        }}
        error={error}
      />
    </TimeFormDialog>
  );
});
