/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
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
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProjectHealth, TProjectOverview, TProjectUpdate } from "@plane/types";
// components
import {
  FirstVersionButton,
  FirstVersionNotes,
  OtherReadersNote,
  useFirstVersion,
} from "@/components/ai/first-version";
import { htmlToText, markAsTaken, textToHtml } from "@/components/ai/text";
import { WriteButton } from "@/components/ai/write-button";
import { showTimeError } from "@/components/time-tracking/helper";
// services
import { ProjectOverviewService } from "@/services/project/project-overview.service";

const projectOverviewService = new ProjectOverviewService();

const HEALTHS: TProjectHealth[] = ["on_track", "at_risk", "off_track"];
const TEAM_ONLY = "team";

type Props = {
  workspaceSlug: string;
  projectId: string;
  projectName: string;
  clients: TProjectOverview["clients"];
  /** How the project was going last time */
  health: TProjectHealth;
  /** Set to change an update instead of posting a new one */
  update?: TProjectUpdate;
  onClose: () => void;
  onSaved: () => void;
};

function UpdateForm(props: Props) {
  const { workspaceSlug, projectId, projectName, clients, health: lastHealth, update, onClose, onSaved } = props;
  const onlyClient = clients.length === 1 ? clients[0] : undefined;
  // states
  const [health, setHealth] = useState(update?.health ?? lastHealth);
  const [text, setText] = useState(update?.text ?? "");
  // With more clients in a project, someone has to pick who reads it
  const [companyId, setCompanyId] = useState(update ? update.company_id : (onlyClient?.id ?? null));
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // refs
  const textRef = useRef(text);
  const aiActionId = useRef<string>(undefined);
  // hooks
  const { t } = useTranslation();

  const changeText = (next: string, actionId?: string) => {
    textRef.current = next;
    setText(next);
    setError(undefined);
    if (actionId) aiActionId.current = actionId;
  };

  const version = useFirstVersion({
    workspaceSlug,
    projectId,
    clients,
    readerId: companyId,
    readText: () => textRef.current,
    onText: changeText,
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setError(t("project_overview.form.text_required"));
      return;
    }
    if (version.isForOthers) return;
    setIsSaving(true);
    const data = { health, text: text.trim(), company_id: companyId };
    try {
      let savedId = update?.id;
      if (savedId) await projectOverviewService.editUpdate(workspaceSlug, projectId, savedId, data);
      else savedId = (await projectOverviewService.postUpdate(workspaceSlug, projectId, data)).id;
      // The card shows the mark, so it has to be there before the updates load again
      if (aiActionId.current) await markAsTaken(workspaceSlug, aiActionId.current, "project_update", savedId);
      const client = clients.find(({ id }) => id === companyId);
      setToast({
        type: "success",
        title: t(update ? "project_overview.form.saved" : "project_overview.form.posted"),
        message: client
          ? t("project_overview.form.posted_client", { client: client.name })
          : t("project_overview.form.posted_team"),
      });
      onSaved();
      onClose();
    } catch (saveError) {
      showTimeError(t("project_overview.form.failed"), saveError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("project_overview.form.title", { project: projectName })}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <Tabs
              variant="contained"
              stretch="full"
              value={health}
              onValueChange={(value) => setHealth(value as TProjectHealth)}
            >
              <TabsList aria-label={t("project_overview.health.label")}>
                {HEALTHS.map((value) => (
                  <Tab key={value} value={value} label={t(`project_overview.health.${value}`)} />
                ))}
              </TabsList>
            </Tabs>
            {!update && <FirstVersionButton workspaceSlug={workspaceSlug} projectId={projectId} version={version} />}
            <div className="flex flex-col gap-1.5">
              <TextAreaField
                size="lg"
                name="text"
                label={t("project_overview.form.text")}
                placeholder={t("project_overview.form.text_placeholder")}
                rows={5}
                maxLength={5000}
                value={text}
                error={error}
                onChange={(e) => {
                  changeText(e.target.value);
                  if (e.target.value.trim()) return;
                  aiActionId.current = undefined;
                  version.clear();
                }}
              />
              <div className="self-end">
                <WriteButton
                  workspaceSlug={workspaceSlug}
                  projectId={projectId}
                  place="update"
                  look="text"
                  getHtml={() => textToHtml(text)}
                  onTake={(html, actionId) => changeText(htmlToText(html), actionId)}
                />
              </div>
            </div>
            {!update && <FirstVersionNotes version={version} health={health} onHealth={setHealth} />}
            {onlyClient ? (
              <CheckboxField
                size="lg"
                name="show_client"
                label={t("project_overview.form.show_client", { client: onlyClient.name })}
                description={t("project_overview.form.show_client_description")}
                checked={companyId === onlyClient.id}
                onCheckedChange={(checked) => setCompanyId(checked ? onlyClient.id : null)}
              />
            ) : (
              clients.length > 1 && (
                <SelectField
                  size="lg"
                  label={t("project_overview.form.who")}
                  options={[
                    { value: TEAM_ONLY, label: t("project_overview.updates.team_only") },
                    ...clients.map(({ id, name }) => ({ value: id, label: name })),
                  ]}
                  value={companyId ?? TEAM_ONLY}
                  onValueChange={(value) => setCompanyId(!value || value === TEAM_ONLY ? null : value)}
                />
              )
            )}
            <OtherReadersNote version={version} />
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
          label={t(update ? "project_overview.form.save" : "project_overview.form.post")}
          loading={isSaving}
          disabled={version.isForOthers}
        />
      </DialogActions>
    </form>
  );
}

/** How the project is going, what's new, and whether the client may read it. */
export function UpdateDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <UpdateForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
