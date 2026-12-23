/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useId, useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { CalendarOutline, CloseOutline, RemoveOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { TBulkPicks, TBulkValues } from "@plane/types";
import { cn, getDate, renderFormattedPayloadDate } from "@plane/utils";
// components
import { CycleSelect } from "@/components/dropdowns/cycle/cycle-select";
import { LabelSelect } from "@/components/dropdowns/label/label-select";
import { MemberSelect } from "@/components/dropdowns/member/member-select";
import { ModuleSelect } from "@/components/dropdowns/module/module-select";
import { PrioritySelect } from "@/components/dropdowns/priority/priority-select";
import { StateSelect } from "@/components/dropdowns/state/state-select";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import { useUserProfile } from "@/hooks/store/user";
import { useClients } from "@/hooks/use-clients";
import { useCanSeeHours } from "@/hooks/use-planned-hours";
// local imports
import type { TBulkDialogFrameProps, TBulkDialogProps } from "./dialog";
import { BulkDialog, BulkDialogForm, useBulkSubmit } from "./dialog";
import { LineSelect, useSharedLines } from "./line-select";

const MODES = ["add", "replace"] as const satisfies readonly TBulkPicks["mode"][];

// What a select can hold for sharing, next to the ids of clients
const THEIR_CLIENT = "their_client";
const NOBODY = "nobody";

type TPicksKey = "people" | "labels" | "modules";
type TDateKey = "start_date" | "target_date";

type TFieldProps = {
  label: string;
  /** Whether something was picked, so there's something to take back. */
  isPicked: boolean;
  onLeave: () => void;
  /** What stands between the field and its button. */
  aside?: ReactNode;
  /** On a phone it needs a line of its own, or the field gets too small to read. */
  hasWideAside?: boolean;
  children: ReactNode;
};

/** One line of the dialog. On a phone the name stands above the field. */
function Field(props: TFieldProps) {
  const { label, isPicked, onLeave, aside, hasWideAside = false, children } = props;
  const labelId = useId();
  // plane hooks
  const { t } = useTranslation();
  const leaveLabel = t("bulk_changes.change.leave", { field: label });

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <span id={labelId} className="shrink-0 text-body-xs-medium text-secondary sm:w-24">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-nowrap">
        <div className="min-w-0 flex-1">{children}</div>
        {aside && (
          <div className={cn("w-fit shrink-0", { "max-sm:order-last max-sm:w-full": hasWideAside })}>{aside}</div>
        )}
        {/* Keeps its room, so nothing jumps when something is picked */}
        <span className="grid size-7 shrink-0 place-items-center">
          {isPicked && (
            <Tooltip label={leaveLabel} layout="stacked">
              <IconButton
                variant="ghost"
                size="md"
                aria-label={leaveLabel}
                icon={<Icon icon={CloseOutline} />}
                onClick={onLeave}
              />
            </Tooltip>
          )}
        </span>
      </div>
    </div>
  );
}

const ChangeForm = observer(function ChangeForm(props: TBulkDialogProps) {
  const { workspaceSlug, issueIds, projectIds, onClose } = props;
  // states
  const [values, setValues] = useState<TBulkValues>({});
  // store hooks
  const { getProjectById } = useProject();
  const { data: userProfile } = useUserProfile();
  const {
    project: { getProjectMemberIds, fetchProjectMembers },
  } = useMember();
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();
  const { isSubmitting, error, clearError, submit } = useBulkSubmit(props);
  // derived values
  const project = projectIds.length === 1 ? getProjectById(projectIds[0]) : undefined;
  const canSeeHours = useCanSeeHours(workspaceSlug, project?.id);
  const lines = useSharedLines(workspaceSlug, canSeeHours ? project?.id : undefined, issueIds);
  const projectClients =
    clients?.filter((client) => !client.archived_at && client.project_ids.some((id) => projectIds.includes(id))) ?? [];

  // People can only be picked if they're on every one of these projects
  useSWR(projectIds.length > 1 ? `BULK_CHANGE_MEMBERS_${projectIds.join("_")}` : null, () =>
    Promise.all(
      projectIds.filter((id) => !getProjectMemberIds(id, false)).map((id) => fetchProjectMembers(workspaceSlug, id))
    )
  );
  const [firstMembers, ...otherMembers] = projectIds.map((id) => getProjectMemberIds(id, false) ?? []);
  const sharedMembers = firstMembers?.filter((id) => otherMembers.every((members) => members.includes(id))) ?? [];

  const change = (changed: Partial<TBulkValues>): void => {
    clearError();
    setValues((current) => ({ ...current, ...changed }));
  };
  const leave = (key: keyof TBulkValues): void => {
    clearError();
    setValues(({ [key]: _left, ...rest }) => rest);
  };
  /** Adding nothing isn't a change. Replacing with nothing is. */
  const changePicks = (key: TPicksKey, picks: TBulkPicks): void =>
    picks.ids.length || picks.mode === "replace" ? change({ [key]: picks }) : leave(key);

  const picksProps = (key: TPicksKey, label: string, empty: string) => {
    const picks = values[key] ?? { ids: [], mode: "add" as const };
    return {
      field: {
        label,
        isPicked: key in values,
        onLeave: () => leave(key),
        hasWideAside: true,
        aside: (
          <Tabs
            variant="contained"
            stretch="auto"
            value={picks.mode}
            onValueChange={(mode) => changePicks(key, { ...picks, mode: mode as TBulkPicks["mode"] })}
          >
            <TabsList aria-label={t("bulk_changes.change.mode", { field: label })}>
              {MODES.map((mode) => (
                <Tab key={mode} value={mode} label={t(`bulk_changes.change.${mode}`)} />
              ))}
            </TabsList>
          </Tabs>
        ),
      },
      select: {
        variant: "select-md" as const,
        className: "w-full max-w-none",
        value: picks.ids,
        onChange: (ids: string[]) => changePicks(key, { ...picks, ids }),
        placeholder: picks.mode === "replace" ? empty : t("bulk_changes.change.no_change"),
      },
    };
  };

  const dateField = (key: TDateKey, label: string) => {
    const value = values[key];
    return (
      <Field
        label={label}
        isPicked={key in values}
        onLeave={() => leave(key)}
        aside={
          value === null ? null : (
            <Tooltip label={t("bulk_changes.change.clear_date")} layout="stacked">
              <IconButton
                variant="ghost"
                size="md"
                aria-label={`${t("bulk_changes.change.clear_date")}: ${label}`}
                icon={<Icon icon={RemoveOutline} />}
                onClick={() => change({ [key]: null })}
              />
            </Tooltip>
          )
        }
      >
        <DateSelect
          variant="select-md"
          className="w-full max-w-none"
          value={value ? (getDate(value) ?? null) : null}
          onChange={(date) => change({ [key]: renderFormattedPayloadDate(date) ?? null })}
          weekStartsOn={userProfile?.start_of_the_week}
          icon={<CalendarOutline />}
          placeholder={value === null ? t("bulk_changes.change.no_date") : t("bulk_changes.change.no_change")}
        />
      </Field>
    );
  };

  const people = picksProps("people", t("bulk_changes.change.people"), t("bulk_changes.change.nobody"));
  const labels = picksProps("labels", t("bulk_changes.change.labels"), t("bulk_changes.change.no_labels"));
  const modules = picksProps("modules", t("bulk_changes.change.module"), t("bulk_changes.change.no_modules"));

  const sharingOptions = [
    ...(projectClients.length > 1 ? [{ value: THEIR_CLIENT, label: t("bulk_changes.change.share") }] : []),
    ...projectClients.map((client) => ({
      value: client.id,
      label: t("bulk_changes.change.share_with", { client: client.name }),
    })),
    { value: NOBODY, label: t("bulk_changes.change.stop_sharing") },
  ];
  const sharing = values.client
    ? values.client.is_shared
      ? (values.client.company_id ?? THEIR_CLIENT)
      : NOBODY
    : null;
  const changeSharing = (value: string | null): void => {
    if (!value) return leave("client");
    change({
      client: {
        is_shared: value !== NOBODY,
        company_id: [NOBODY, THEIR_CLIENT].includes(value) ? null : value,
      },
    });
  };

  const title = t("bulk_changes.change.title", { count: issueIds.length });

  return (
    <BulkDialogForm
      title={title}
      description={t("bulk_changes.change.intro")}
      submitLabel={title}
      canSubmit={Object.keys(values).length > 0}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={() => void submit({ kind: "set", values })}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        {project && (
          <Field
            label={t("bulk_changes.change.state")}
            isPicked={"state_id" in values}
            onLeave={() => leave("state_id")}
          >
            <StateSelect
              variant="select-md"
              className="w-full max-w-none"
              projectId={project.id}
              value={values.state_id}
              onChange={(state_id) => change({ state_id })}
              placeholder={t("bulk_changes.change.no_change")}
            />
          </Field>
        )}
        <Field
          label={t("bulk_changes.change.priority")}
          isPicked={"priority" in values}
          onLeave={() => leave("priority")}
        >
          <PrioritySelect
            variant="select-md"
            className="w-full max-w-none"
            value={values.priority}
            onChange={(priority) => change({ priority })}
            placeholder={t("bulk_changes.change.no_change")}
          />
        </Field>
        <Field {...people.field}>
          <MemberSelect
            multiple
            {...people.select}
            {...(project ? { projectId: project.id } : { memberIds: sharedMembers })}
          />
        </Field>
        {dateField("start_date", t("bulk_changes.change.start_date"))}
        {dateField("target_date", t("bulk_changes.change.due_date"))}
        {project && (
          <Field {...labels.field}>
            <LabelSelect projectId={project.id} {...labels.select} />
          </Field>
        )}
        {project?.module_view && (
          <Field {...modules.field}>
            <ModuleSelect multiple projectId={project.id} {...modules.select} />
          </Field>
        )}
        {project?.cycle_view && (
          <Field
            label={t("bulk_changes.change.cycle")}
            isPicked={"cycle_id" in values}
            onLeave={() => leave("cycle_id")}
          >
            <CycleSelect
              variant="select-md"
              className="w-full max-w-none"
              projectId={project.id}
              value={values.cycle_id}
              onChange={(cycle_id) => change({ cycle_id })}
              placeholder={values.cycle_id === null ? t("cycle.no_cycle") : t("bulk_changes.change.no_change")}
            />
          </Field>
        )}
        {lines.length > 0 && (
          <Field
            label={t("planned_hours.line")}
            isPicked={"service_id" in values}
            onLeave={() => leave("service_id")}
          >
            <LineSelect
              lines={lines}
              value={values.service_id}
              onChange={(service_id) => change({ service_id })}
            />
          </Field>
        )}
        {projectClients.length > 0 && (
          <Field label={t("bulk_changes.change.client")} isPicked={"client" in values} onLeave={() => leave("client")}>
            <SelectField
              size="md"
              aria-label={t("bulk_changes.change.client")}
              options={sharingOptions}
              value={sharing}
              placeholder={t("bulk_changes.change.no_change")}
              onValueChange={changeSharing}
            />
          </Field>
        )}
        {!project && <p className="text-body-xs-regular text-tertiary">{t("bulk_changes.change.one_project")}</p>}
      </div>
    </BulkDialogForm>
  );
});

/** Sets fields of many work items at once. */
export function ChangeDialog(props: TBulkDialogFrameProps) {
  const { isOpen, onClosed, ...formProps } = props;

  return (
    <BulkDialog isOpen={isOpen} onClose={formProps.onClose} onClosed={onClosed}>
      <ChangeForm {...formProps} />
    </BulkDialog>
  );
}
