/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
// hooks
import useDebounce from "@/hooks/use-debounce";
// services
import { WorkspaceService } from "@/services/workspace.service";
// local imports
import type { TTimeProject } from "./use-time-choices";
import { useTimeChoices } from "./use-time-choices";

const workspaceService = new WorkspaceService();

const PAUSE = 300;
const NO_ITEM = "none";

/** A work item with its key and name, and the project it's in. */
type TItem = { id: string; label: string; projectId: string };

/** What time is for: a project, and a work item if there is one. */
export type TTimeWork = { projectId: string | null; item: { id: string; label: string } | null };

export const NO_WORK: TTimeWork = { projectId: null, item: null };

const getId = (row: { id: string }) => row.id;
const getLabel = (row: TItem) => row.label;

type TWorkItemFieldProps = {
  workspaceSlug: string;
  label: string;
  /** Where to look. Empty: everywhere. */
  projectId: string | null;
  /** The projects time can go in. The search also finds work items in ones people only read. */
  projects: TTimeProject[];
  value: { id: string; label: string } | null;
  onChange: (item: TItem | null) => void;
};

/** Finds a work item by its name or number, and takes it away again. */
export function WorkItemField(props: TWorkItemFieldProps) {
  const { workspaceSlug, label, projectId, projects, value, onChange } = props;
  // states
  const [search, setSearch] = useState("");
  // hooks
  const query = useDebounce(search, PAUSE);
  const { t } = useTranslation();
  const { data: found = [] } = useSWR(
    `TIME_WORK_ITEMS_${workspaceSlug}_${projectId ?? ""}_${query}`,
    async (): Promise<TItem[]> => {
      const { results } = await workspaceService.searchWorkspace(workspaceSlug, {
        search: query,
        workspace_search: !projectId,
        ...(projectId && { project_id: projectId }),
      });
      return results.issue.map((item) => ({
        id: item.id,
        label: `${item.project__identifier}-${item.sequence_id} ${item.name}`,
        projectId: item.project_id,
      }));
    },
    { keepPreviousData: true, revalidateOnFocus: false }
  );
  // derived values
  const items = found.filter((row) => projects.some(({ id }) => id === row.projectId));
  const offered = value ? [{ id: NO_ITEM, label: t("time_weeks.work.no_item"), projectId: "" }, ...items] : items;
  const known =
    value && !items.some(({ id }) => id === value.id)
      ? [{ ...value, projectId: projectId ?? "" }, ...offered]
      : offered;

  return (
    <ComboboxField<string, TItem>
      size="lg"
      label={label}
      placeholder={t("time.form.work_item_placeholder")}
      searchLabel={t("time.form.work_item_search")}
      empty={t("time.form.work_item_empty")}
      items={known}
      filteredItems={offered}
      getItemValue={getId}
      getItemLabel={getLabel}
      onInputValueChange={(typed, details) => {
        // Closing the list clears its search too, which must not start a new one
        if (details.reason === "input-change") setSearch(typed);
      }}
      value={value?.id ?? null}
      onValueChange={(id) => onChange(items.find((row) => row.id === id) ?? null)}
    />
  );
}

type Props = {
  workspaceSlug: string;
  value: TTimeWork;
  onChange: (work: TTimeWork) => void;
  /** Whose time it is. Left out: the reader's. */
  personId?: string;
  /** Says that a project is missing. */
  error?: string;
  isProjectRequired?: boolean;
};

/** Picks a project and a work item. Picking the work item first fills in its project. */
export const ProjectAndItem = observer(function ProjectAndItem(props: Props) {
  const { workspaceSlug, value, onChange, personId, error, isProjectRequired = true } = props;
  // hooks
  const { contains } = useFilter();
  const { t } = useTranslation();
  const { projects } = useTimeChoices(workspaceSlug, personId);
  // derived values
  const { projectId, item } = value;

  return (
    <>
      <ComboboxField<string, TTimeProject>
        size="lg"
        label={t("time.report.project")}
        required={isProjectRequired}
        placeholder={t("time_weeks.work.pick_project")}
        searchLabel={t("time_weeks.work.pick_project")}
        empty={t("time_weeks.work.no_project_found")}
        items={projects}
        getItemValue={getId}
        getItemLabel={(project) => project.name}
        filter={(project, typed) => contains(project.name, typed)}
        value={projectId}
        onValueChange={(id) => {
          if (id && id !== projectId) onChange({ projectId: id, item: null });
        }}
        error={error}
      />
      <WorkItemField
        workspaceSlug={workspaceSlug}
        label={t("time_weeks.work.item")}
        projectId={projectId}
        projects={projects}
        value={item}
        onChange={(picked) => onChange({ projectId: picked?.projectId ?? projectId, item: picked })}
      />
    </>
  );
});
