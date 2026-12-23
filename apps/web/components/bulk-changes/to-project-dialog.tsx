/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TBulkPreview, TNamedCount } from "@plane/types";
// components
import { ProjectSelect } from "@/components/dropdowns/project/project-select";
import { StateSelect } from "@/components/dropdowns/state/state-select";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUserPermissions } from "@/hooks/store/user";
// local imports
import type { TBulkDialogFrameProps, TBulkDialogProps } from "./dialog";
import { BulkDialog, BulkDialogForm, useBulkSubmit } from "./dialog";
import { PreviewError, PreviewLoader, useBulkPreview } from "./preview";
import { SkippedList } from "./skipped-list";

const KINDS = ["move", "copy"] as const;
type TKind = (typeof KINDS)[number];

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

const namesOf = (counts: TNamedCount[]): string => counts.map(({ name }) => name).join(", ");

type TPlanProps = {
  preview: TBulkPreview;
  kind: TKind;
  project: { id: string; name: string };
  stateId: string | undefined;
  onPickState: (stateId: string) => void;
};

/** What comes along, what doesn't, and who sees it there. */
function Plan(props: TPlanProps) {
  const { preview, kind, project, stateId, onPickState } = props;
  const { left_behind: left, shown_to: shownTo, skipped } = preview;
  // refs
  const stateLabelId = useId();
  // plane hooks
  const { t } = useTranslation();

  const lines = left
    ? [
        left.labels.length &&
          t("bulk_changes.project.labels", {
            count: left.labels.length,
            project: project.name,
            names: namesOf(left.labels),
          }),
        left.people.length &&
          t("bulk_changes.project.people", { count: left.people.length, names: namesOf(left.people) }),
        left.sub_items && t("bulk_changes.project.sub_items", { count: left.sub_items }),
        left.parents && t("bulk_changes.project.parents", { count: left.parents }),
        left.relations && t("bulk_changes.project.relations", { count: left.relations }),
        left.cycles && left.modules
          ? t("bulk_changes.project.cycles_and_modules")
          : (left.cycles && t("bulk_changes.project.cycles")) || (left.modules && t("bulk_changes.project.modules")),
        left.estimates && t("bulk_changes.project.estimates"),
      ].filter((line): line is string => !!line)
    : [];

  return (
    <>
      {!preview.will_change && (
        <p className="text-body-sm-regular text-secondary">
          {t("bulk_changes.project.nothing", { project: project.name })}
        </p>
      )}
      {preview.needs_state && (
        <div role="group" aria-labelledby={stateLabelId} className="flex flex-col gap-1.5">
          <p id={stateLabelId} className="text-body-sm-medium text-primary">
            {t("bulk_changes.project.needs_state", {
              names: namesOf(preview.states_without_match ?? []),
              project: project.name,
            })}
          </p>
          <StateSelect
            variant="select-md"
            className="w-full max-w-none"
            projectId={project.id}
            value={stateId}
            onChange={onPickState}
            placeholder={t("bulk_changes.project.pick_state")}
          />
        </div>
      )}
      {shownTo && (
        <Banner
          placement="inline"
          variant="warning"
          description={t("bulk_changes.project.shown_to", { client: shownTo.name, count: shownTo.count })}
        />
      )}
      {lines.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-body-sm-medium text-primary">{t("bulk_changes.project.left_behind")}</h3>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-body-xs-regular text-secondary">
            {lines.map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}
      {kind === "copy" && preview.will_change > 0 && (
        <p className="text-body-xs-regular text-secondary">{t("bulk_changes.project.originals")}</p>
      )}
      {skipped.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-body-sm-medium text-primary">
            {t("bulk_changes.skipped.title", { count: preview.total - preview.will_change })}
          </h3>
          <SkippedList skipped={skipped} />
        </div>
      )}
    </>
  );
}

const ToProjectForm = observer(function ToProjectForm(props: TBulkDialogProps) {
  const { workspaceSlug, issueIds, projectIds, onClose } = props;
  // states
  const [kind, setKind] = useState<TKind>("move");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [stateId, setStateId] = useState<string | undefined>();
  // store hooks
  const { joinedProjectIds, getProjectById } = useProject();
  const { allowPermissions } = useUserPermissions();
  // hooks
  const { t } = useTranslation();
  const { isSubmitting, error: submitError, clearError, submit } = useBulkSubmit(props);
  const { preview, error, isLoading, retry } = useBulkPreview(
    workspaceSlug,
    issueIds,
    projectId ? { kind, project_id: projectId } : undefined
  );
  // derived values
  const project = projectId ? getProjectById(projectId) : undefined;
  const willChange = preview?.will_change ?? 0;
  // Work that's all in one project can't move to that same project
  const canPick = (id: string): boolean =>
    !(kind === "move" && projectIds.length === 1 && projectIds[0] === id) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, id);
  const hasProjects = joinedProjectIds.some(canPick);

  const pickKind = (picked: TKind): void => {
    clearError();
    setKind(picked);
    if (picked === "move" && projectIds.length === 1 && projectIds[0] === projectId) setProjectId(null);
  };
  const pickProject = (picked: string | null): void => {
    clearError();
    setProjectId(picked);
    setStateId(undefined);
  };

  return (
    <BulkDialogForm
      title={t("bulk_changes.project.title", { count: issueIds.length })}
      submitLabel={
        project && willChange
          ? t(`bulk_changes.project.submit_${kind}`, { count: willChange, project: project.name })
          : t(`bulk_changes.project.${kind}`)
      }
      canSubmit={!!project && !isLoading && willChange > 0 && (!preview?.needs_state || !!stateId)}
      isSubmitting={isSubmitting}
      error={submitError}
      onSubmit={() =>
        projectId && void submit({ kind, project_id: projectId, ...(preview?.needs_state && { state_id: stateId }) })
      }
      onClose={onClose}
    >
      <RadioGroupField<TKind>
        size="md"
        density="comfortable"
        name="kind"
        label={t("bulk_changes.project.what")}
        value={kind}
        onValueChange={pickKind}
      >
        {KINDS.map((option) => (
          <RadioGroupFieldOption
            key={option}
            value={option}
            label={t(`bulk_changes.project.${option}`)}
            description={t(`bulk_changes.project.${option}_description`)}
          />
        ))}
      </RadioGroupField>
      <div role="group" aria-label={t("bulk_changes.project.project")} className="flex flex-col gap-1.5">
        <span className="text-body-sm-medium text-primary">{t("bulk_changes.project.project")}</span>
        {hasProjects ? (
          <ProjectSelect
            variant="select-md"
            className="w-full max-w-none"
            value={projectId}
            onChange={pickProject}
            filterOption={canPick}
            placeholder={t("bulk_changes.project.pick")}
          />
        ) : (
          <p className="text-body-sm-regular text-secondary">{t("bulk_changes.project.no_projects")}</p>
        )}
      </div>
      {project && (
        <section
          aria-label={project.name}
          aria-busy={isLoading}
          className="flex flex-col gap-4 border-t border-subtle pt-4 empty:hidden"
        >
          {isLoading && <PreviewLoader />}
          {error && <PreviewError title={t("bulk_changes.project.load_failed")} error={error} onRetry={retry} />}
          {preview && !isLoading && (
            <Plan
              preview={preview}
              kind={kind}
              project={project}
              stateId={stateId}
              onPickState={(picked) => {
                clearError();
                setStateId(picked);
              }}
            />
          )}
        </section>
      )}
    </BulkDialogForm>
  );
});

/** Moves many work items to another project, or puts copies there. */
export function ToProjectDialog(props: TBulkDialogFrameProps) {
  const { isOpen, onClosed, ...formProps } = props;

  return (
    <BulkDialog isOpen={isOpen} onClose={formProps.onClose} onClosed={onClosed}>
      <ToProjectForm {...formProps} />
    </BulkDialog>
  );
}
