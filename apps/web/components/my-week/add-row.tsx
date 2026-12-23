/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TWeekWork } from "@plane/types";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
import type { TTimeWork } from "@/components/time-tracking/project-and-item";
import { NO_WORK, ProjectAndItem } from "@/components/time-tracking/project-and-item";
import { useEntryPlace } from "@/components/time-tracking/use-entry-place";
import { useTimeChoices } from "@/components/time-tracking/use-time-choices";
// local imports
import { getWorkKey } from "./helper";

const NO_LINE = "none";

type Props = {
  workspaceSlug: string;
  /** Whose week it is, when that isn't the reader's. */
  userId?: string;
  /** The first day of the week, for the lines that take time then. */
  day: string;
  onClose: () => void;
  onAdd: (work: TWeekWork) => void;
};

const AddRowForm = observer(function AddRowForm(props: Props) {
  const { workspaceSlug, userId, day, onClose, onAdd } = props;
  // states
  const [picked, setPicked] = useState<TTimeWork | undefined>();
  const [pickedLine, setPickedLine] = useState<{ work: TTimeWork; id: string } | undefined>();
  const [error, setError] = useState<string | undefined>();
  // hooks
  const { t } = useTranslation();
  const { projects } = useTimeChoices(workspaceSlug, userId);
  // derived values
  const work = picked ?? { ...NO_WORK, projectId: projects.length === 1 ? (projects[0]?.id ?? null) : null };
  const { projectId, item } = work;
  const { choices, hasTwoClients } = useEntryPlace(
    projectId ? { workspaceSlug, projectId, issueId: item?.id ?? null, userId } : undefined,
    day
  );
  const lines = choices?.lines ?? [];
  // A line for one work item says nothing about the next one
  const lineId = (pickedLine?.work === work ? pickedLine.id : undefined) ?? choices?.picked_id ?? NO_LINE;
  const hint = hasTwoClients ? t("time_weeks.work.two_clients") : undefined;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const project = projects.find(({ id }) => id === projectId);
    if (!project) {
      setError(t("time_weeks.work.project_required"));
      return;
    }
    const line = lines.find(({ id }) => id === lineId);
    const added = {
      project_id: project.id,
      project_name: project.name,
      issue_id: item?.id ?? null,
      work_item: item?.label ?? "",
      service_id: line?.id ?? null,
      line_name: line?.name ?? null,
    };
    onAdd({ ...added, key: getWorkKey(added) });
    onClose();
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_weeks.week.add_row")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">
            <ProjectAndItem
              workspaceSlug={workspaceSlug}
              personId={userId}
              value={work}
              onChange={(next) => {
                setPicked(next);
                setError(undefined);
              }}
              error={error}
            />
            {lines.length > 0 && (
              <SelectField
                size="lg"
                label={t("budgets.entry.line")}
                options={[
                  { value: NO_LINE, label: t("budgets.entry.none") },
                  ...lines.map((line) => ({
                    value: line.id,
                    label: line.name,
                    description: hasTwoClients && line.client_name ? line.client_name : getBudgetLabel(line, lines),
                  })),
                ]}
                value={lineId}
                hint={lineId === NO_LINE ? hint : undefined}
                onValueChange={(id) => {
                  if (!id) return;
                  setPicked(work);
                  setPickedLine({ work, id });
                }}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={t("time_weeks.week.add")} />
      </DialogActions>
    </form>
  );
});

/** Something else someone worked on this week. The row is there right away, and saved with its first hours. */
export function AddRowDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && formProps.onClose()}>
      <DialogContent size="xs">
        <AddRowForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
