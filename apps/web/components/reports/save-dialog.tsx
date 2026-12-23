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
import { Icon } from "@makeplane/propel/components/icon";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { LinkOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReport, TReportDefinition } from "@plane/types";
import { copyUrlToClipboard } from "@plane/utils";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useUser } from "@/hooks/store/user";
import { useReloadReports } from "@/hooks/use-reports";
// services
import type { TReportError } from "@/services/reports.service";
import { ReportsService } from "@/services/reports.service";
// local imports
import { getReportUrl } from "./helper";
import { ShareField } from "./share-field";

const reportsService = new ReportsService();

const NO_PROJECT = "none";

type TErrors = Partial<Record<"name" | "people" | "project_id", string>>;

type Props = {
  workspaceSlug: string;
  /** A new report asks for everything. A saved one for what it's called, or who can open it. */
  part: "all" | "details" | "sharing";
  report?: TReport;
  definition: TReportDefinition;
  /** What a new one is called until someone changes it */
  startName?: string;
  /** Why it has to be saved now */
  note?: string;
  onClose: () => void;
  onSaved: (report: TReport) => void;
};

const TITLES: Record<Props["part"], string> = {
  all: "reports.save.title",
  details: "reports.save.edit",
  sharing: "reports.share.title",
};

const SaveForm = observer(function SaveForm(props: Props) {
  const { workspaceSlug, part, report, definition, startName, note, onClose, onSaved } = props;
  // states
  const [name, setName] = useState(report?.name ?? startName ?? "");
  const [text, setText] = useState(report?.text ?? "");
  const [projectId, setProjectId] = useState(report?.project_id ?? null);
  const [sharing, setSharing] = useState(report?.sharing ?? "private");
  const [people, setPeople] = useState(report?.people ?? []);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { data: user } = useUser();
  const { joinedProjectIds, getProjectById } = useProject();
  const reloadReports = useReloadReports();
  // derived values
  const hasDetails = part !== "sharing";
  const hasSharing = part !== "details";
  // Clients aren't in a project, so a report about them can't be either
  const canHaveProject = definition.source !== "clients";
  const projects = joinedProjectIds.map((id) => ({ value: id, label: getProjectById(id)?.name ?? "" }));
  const hiddenProject =
    projectId && !joinedProjectIds.includes(projectId)
      ? [{ value: projectId, label: getProjectById(projectId)?.name ?? t("reports.save.hidden_project") }]
      : [];

  const getErrors = (): TErrors => ({
    ...(hasDetails && !name.trim() ? { name: t("reports.save.name_required") } : {}),
    ...(hasSharing && sharing === "people" && people.length === 0 ? { people: t("reports.share.pick_required") } : {}),
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = getErrors();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setIsSaving(true);
    const details = { name: name.trim(), text: text.trim(), project_id: canHaveProject ? projectId : null };
    // The people stay when someone goes back to private, so they're there when it's shared again
    const access = { sharing, people };
    try {
      const saved = report
        ? await reportsService.update(workspaceSlug, report.id, {
            // What's counted goes along with the project, because both decide what leaves the team
            ...(hasDetails ? { ...details, definition: report.definition } : {}),
            ...(hasSharing ? access : {}),
          })
        : await reportsService.create(workspaceSlug, { ...details, ...access, definition });
      void reloadReports();
      setToast({
        type: "success",
        title: t("reports.save.saved"),
        message: report ? undefined : t("reports.save.saved_description"),
      });
      onSaved(saved);
    } catch (error) {
      const { field, error: reason } = (error ?? {}) as TReportError;
      if (field === "project_id" || field === "people") setErrors({ [field]: reason });
      else showTimeError(t("reports.save.failed"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const handleCopyLink = async () => {
    if (!report) return;
    await copyUrlToClipboard(getReportUrl(workspaceSlug, report.id));
    setToast({
      type: "success",
      title: t("reports.share.link_copied"),
      message: t("reports.share.link_copied_description"),
    });
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(TITLES[part])}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {note && <p className="text-body-sm-regular text-secondary">{note}</p>}
            {hasDetails && (
              <>
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="name"
                  autoComplete="off"
                  label={t("reports.save.name")}
                  placeholder={t("reports.save.name_placeholder")}
                  maxLength={100}
                  value={name}
                  error={errors.name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors({});
                  }}
                />
                <InputField
                  size="lg"
                  orientation="vertical"
                  name="text"
                  autoComplete="off"
                  label={t("reports.save.text")}
                  placeholder={t("reports.save.text_placeholder")}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </>
            )}
            {hasSharing && (
              <ShareField
                workspaceSlug={workspaceSlug}
                sharing={sharing}
                people={people}
                ownerName={report && report.owner_id !== user?.id ? report.owner_name : undefined}
                error={errors.people}
                onChange={(change) => {
                  setSharing(change.sharing ?? sharing);
                  setPeople(change.people ?? people);
                  setErrors({});
                }}
              />
            )}
            {hasDetails && canHaveProject && (
              <SelectField
                size="lg"
                label={t("reports.save.project")}
                options={[{ value: NO_PROJECT, label: t("reports.save.no_project") }, ...projects, ...hiddenProject]}
                value={projectId ?? NO_PROJECT}
                hint={t("reports.save.project_description")}
                error={errors.project_id}
                onValueChange={(value) => {
                  setProjectId(!value || value === NO_PROJECT ? null : value);
                  setErrors({});
                }}
              />
            )}
            {part === "sharing" && (
              <span className="self-start">
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={LinkOutline} />}
                  label={t("reports.share.copy_link")}
                  onClick={() => void handleCopyLink()}
                />
              </span>
            )}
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
          label={t("reports.save.action")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** What a report is called, what it's for, who can open it and which project it belongs to. */
export function SaveDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <SaveForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
