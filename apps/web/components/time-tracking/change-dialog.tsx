/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { groupBy, sortBy, uniqBy } from "lodash-es";
import { observer } from "mobx-react";
import useSWR from "swr";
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
import type { TTimeChanges } from "@plane/types";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { today } from "./helper";
import { HoursField } from "./hours-field";
import { WorkItemField } from "./project-and-item";
import { useTimeChoices } from "./use-time-choices";

const timeWeeksService = new TimeWeeksService();

const NONE = "none";

/** What the bar changes. Each has a dialog with one field. */
export type TChangeKind = "line" | "work_item" | "billable" | "billed";

type TFieldProps = {
  workspaceSlug: string;
  /** Where the picked entries are, for the lines they can go on. */
  projectIds: string[];
  /** The last day of the picked entries, YYYY-MM-DD. */
  day: string;
  /** Empty while nothing is chosen. */
  onChange: (changes: TTimeChanges | undefined) => void;
};

function LineField(props: TFieldProps) {
  const { workspaceSlug, projectIds, day, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const {
    data: lines,
    error,
    isLoading,
  } = useSWR(
    `TIME_CHANGE_LINES_${workspaceSlug}_${day}_${sortBy(projectIds).join("_")}`,
    async () => {
      const answers = await Promise.all(
        projectIds.map((projectId) => timeWeeksService.projectLines(workspaceSlug, projectId, { date: day }))
      );
      return uniqBy(
        answers.flatMap((answer) => answer.lines),
        "id"
      );
    },
    { revalidateOnFocus: false }
  );
  // derived values
  const hint = lines?.length === 0 ? t("time_weeks.change.no_lines") : undefined;

  return (
    <SelectField
      size="lg"
      label={t("budgets.entry.line")}
      placeholder={t(isLoading ? "time_weeks.common.loading" : "budgets.time.pick_line")}
      hint={hint}
      error={error ? t("time_weeks.change.lines_failed") : undefined}
      options={[
        { value: NONE, label: t("time_weeks.change.no_line") },
        ...Object.entries(groupBy(lines ?? [], "client_name")).map(([client, rows]) => ({
          key: client,
          label: client,
          options: rows.map((line) => ({
            value: line.id,
            label: line.name,
            description: getBudgetLabel(line, rows),
          })),
        })),
      ]}
      onValueChange={(value) => onChange(value ? { service_id: value === NONE ? null : value } : undefined)}
    />
  );
}

const ItemField = observer(function ItemField(props: TFieldProps) {
  const { workspaceSlug, onChange } = props;
  // states
  const [item, setItem] = useState<{ id: string; label: string } | null>(null);
  // hooks
  const { t } = useTranslation();
  const { projects } = useTimeChoices(workspaceSlug);

  return (
    <WorkItemField
      workspaceSlug={workspaceSlug}
      label={t("time.form.work_item")}
      projectId={null}
      projects={projects}
      value={item}
      onChange={(picked) => {
        setItem(picked);
        onChange(picked ? { issue_id: picked.id } : undefined);
      }}
    />
  );
});

function BillableField(props: TFieldProps) {
  const { onChange } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <SelectField
      size="lg"
      label={t("time.billable")}
      placeholder={t("time_weeks.change.pick")}
      options={[
        { value: "yes", label: t("time.report.yes") },
        { value: "no", label: t("time.report.no") },
      ]}
      onValueChange={(value) => onChange(value ? { is_billable: value === "yes" } : undefined)}
    />
  );
}

function BilledField(props: TFieldProps) {
  const { onChange } = props;
  // states
  const [minutes, setMinutes] = useState<number | null>(null);
  // hooks
  const { t } = useTranslation();

  return (
    <HoursField
      name="billed"
      label={t("budgets.entry.billed_hours")}
      hint={t("time_weeks.change.billed_hint")}
      placeholder={t("time_weeks.change.as_worked")}
      allowsNothing
      value={minutes}
      onChange={(value) => {
        setMinutes(value);
        onChange({ billable_minutes: value ?? "worked" });
      }}
    />
  );
}

const FIELDS = {
  line: LineField,
  work_item: ItemField,
  billable: BillableField,
  billed: BilledField,
} as const satisfies Record<TChangeKind, (props: TFieldProps) => React.ReactNode>;

type Props = Omit<TFieldProps, "onChange"> & {
  kind: TChangeKind;
  count: number;
  isSaving: boolean;
  onClose: () => void;
  onSave: (changes: TTimeChanges) => void;
};

function ChangeForm(props: Props) {
  const { kind, count, isSaving, onClose, onSave, ...fieldProps } = props;
  // states
  const [changes, setChanges] = useState<TTimeChanges | undefined>(
    // Left empty, it bills what was worked
    kind === "billed" ? { billable_minutes: "worked" } : undefined
  );
  // hooks
  const { t } = useTranslation();
  // derived values
  const Field = FIELDS[kind];

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (changes) onSave(changes);
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_weeks.change.title", { count })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="pb-1">
            <Field {...fieldProps} onChange={setChanges} />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_weeks.change.save", { count })}
          loading={isSaving}
          disabled={!changes}
        />
      </DialogActions>
    </form>
  );
}

/** One thing to change on every picked entry. */
export function ChangeTimeDialog(props: Omit<Props, "kind" | "day"> & { kind: TChangeKind | undefined; day?: string }) {
  const { kind, day = today(), onClose, ...formProps } = props;

  return (
    <Dialog open={kind !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xs">
        {kind && <ChangeForm {...formProps} kind={kind} day={day} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
