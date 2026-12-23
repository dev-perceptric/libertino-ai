/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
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
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { Icon } from "@makeplane/propel/components/icon";
import { AddOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffKind, TTimeOffRequest } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { getErrorMessage } from "@/components/client-portal/team/helper";
// hooks
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useMySums, useTimeOffKinds, useTimeOffPreview } from "@/hooks/use-time-off";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { DayFields } from "./day-fields";
import { FileField } from "./file-field";
import { KindPicker } from "./kind-picker";
import { PreviewLines, Warning } from "./preview-lines";
import { useTimeOffForm } from "./use-form";
import { useReloadAll } from "./use-reload";
import { useTeam } from "./use-team";
import type { TTeamPerson } from "./use-team";
import { useUploadFile } from "./use-upload-file";

const timeOffService = new TimeOffService();

type Props = {
  workspaceSlug: string;
  /** The one to change. Without it, a new one is sent. */
  request?: TTimeOffRequest;
  onClose: () => void;
};

const RequestForm = observer(function RequestForm(props: Props & { kinds: TTimeOffKind[] }) {
  const { workspaceSlug, request, kinds, onClose } = props;
  // states
  const [file, setFile] = useState<File | null>(null);
  const [showsMore, setShowsMore] = useState(Boolean(request?.note));
  const [daysError, setDaysError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // store hooks
  const { data: currentUser } = useUser();
  const { allowPermissions } = useUserPermissions();
  // hooks
  const { form, change, kind, days, part, isOneDay } = useTimeOffForm(request, kinds);
  const { data: sums } = useMySums(workspaceSlug);
  const {
    preview,
    error: previewError,
    isWaiting,
  } = useTimeOffPreview(
    workspaceSlug,
    days && {
      ...days,
      ...(form.personId ? { person_id: form.personId } : {}),
      ...(request ? { request_id: request.id } : {}),
    }
  );
  const { contains } = useFilter();
  const { t } = useTranslation();
  const team = useTeam();
  const reload = useReloadAll(workspaceSlug);
  const uploadFile = useUploadFile(workspaceSlug);
  const moreId = useId();
  const problemId = useId();
  // Propel types its text area as an input
  const noteRef = useRef<HTMLInputElement>(null);
  // derived values
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const others = team.filter(({ id }) => id !== currentUser?.id);
  const person = others.find(({ id }) => id === form.personId);
  const asks = preview?.asks ?? sums?.asks ?? [];
  // Who else reads the note, besides the admins
  const readers = person ? [person.name] : asks;
  const needsYes = preview ? preview.needs_approval : asks.length > 0;

  const getSubmitLabel = () => {
    if (person) return t("time_off.form.add");
    if (!needsYes) return t("client_portal.common.save");
    // More names don't fit on a button
    return asks.length === 1 ? t("time_off.form.send_to", { name: asks[0] }) : t("time_off.form.send");
  };

  const getDoneTitle = (saved: TTimeOffRequest) => {
    if (person) return t("time_off.form.added", { name: person.name });
    if (saved.state === "waiting") return t("time_off.form.sent_to", { names: saved.waits_for.join(", ") });
    return asks.length > 0 && saved.approved_as === "no_need"
      ? t("time_off.form.saved_told", { names: asks.join(", ") })
      : t("time_off.form.saved");
  };

  const handleMore = () => {
    // The button goes away, so the keyboard moves on to the note
    flushSync(() => setShowsMore(true));
    noteRef.current?.focus();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!days) {
      setDaysError(t(form.firstDay ? "time_off.form.hours_required" : "time_off.form.days_required"));
      return;
    }
    if (preview?.problem) return;
    setIsSaving(true);
    setError(undefined);
    try {
      const data = { ...days, note: form.note.trim() };
      const saved = request
        ? await timeOffService.change(workspaceSlug, request.id, data)
        : await timeOffService.ask(workspaceSlug, { ...data, ...(person ? { person_id: person.id } : {}) });
      setToast({ type: "success", title: getDoneTitle(saved) });
      if (file) await uploadFile(saved.id, file, t("time_off.file.failed"));
      await reload();
      onClose();
    } catch (saveError) {
      setError(getErrorMessage(saveError, t("client_portal.common.try_again")));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(request ? "time_off.form.title_change" : "time_off.ask")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">
            {isAdmin && !request && others.length > 0 && (
              <ComboboxField<string, TTeamPerson>
                size="lg"
                label={t("time_off.form.for")}
                items={[{ id: "", name: t("time_off.form.me") }, ...others]}
                value={form.personId}
                onValueChange={(personId) => change({ personId: personId ?? "" })}
                getItemValue={(option) => option.id}
                getItemLabel={(option) => option.name}
                filter={(option, query) => contains(option.name, query)}
                empty={t("common.search.no_matches_found")}
                searchLabel={t("approvals.away.find")}
                placeholder={t("approvals.away.find")}
                hint={person ? t("time_off.form.for_hint") : undefined}
              />
            )}
            <KindPicker
              label={t("time_off.form.kind")}
              kinds={kinds}
              value={kind?.id}
              onChange={(kindId) => change({ kindId })}
            />
            <DayFields
              form={form}
              part={part}
              isOneDay={isOneDay}
              unit={kind?.unit ?? "days"}
              error={daysError}
              onChange={(changes) => {
                change(changes);
                setDaysError(undefined);
              }}
            />
            {showsMore ? (
              <div id={moreId} className="flex flex-col gap-3">
                <TextAreaField
                  ref={noteRef}
                  size="lg"
                  name="note"
                  autoResize
                  maxRows={8}
                  maxLength={2000}
                  label={t("time_off.form.note")}
                  hint={
                    readers.length > 0
                      ? t("time_off.form.note_hint", { names: readers.join(", ") })
                      : t("time_off.form.note_hint_admins")
                  }
                  value={form.note}
                  onChange={(e) => change({ note: e.target.value })}
                />
                <FileField
                  file={file ?? request?.file ?? null}
                  label={t("time_off.file.add")}
                  onPick={setFile}
                  onRemove={file ? () => setFile(null) : undefined}
                />
              </div>
            ) : (
              <span className="self-start">
                <Button
                  variant="ghost"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("time_off.form.more")}
                  onClick={handleMore}
                />
              </span>
            )}
            <PreviewLines
              workspaceSlug={workspaceSlug}
              preview={preview}
              isWaiting={isWaiting}
              hasFailed={Boolean(previewError)}
              needsHours={Boolean(form.firstDay && !days)}
              personName={person?.name}
              personId={person?.id ?? currentUser?.id}
            />
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      {/* Outside the part that scrolls, so it's never out of sight while the button is off */}
      <div id={problemId} aria-live="polite" className="px-4 pb-3 empty:hidden">
        {preview?.problem && <Warning text={preview.problem} />}
      </div>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          aria-describedby={preview?.problem ? problemId : undefined}
          variant="primary"
          size="lg"
          stretch="auto"
          label={getSubmitLabel()}
          loading={isSaving}
          disabled={Boolean(preview?.problem)}
        />
      </DialogActions>
    </form>
  );
});

/** The form only starts when the kinds are here, so the first one is picked from the start. */
function RequestFormLoader(props: Props) {
  const { workspaceSlug, request } = props;
  const { data: kinds, error, mutate } = useTimeOffKinds(workspaceSlug);
  const { t } = useTranslation();

  if (kinds) {
    // Someone can still change a request of a kind that was archived since
    const isListed = !request || kinds.some(({ id }) => id === request.kind.id);
    return <RequestForm {...props} kinds={isListed ? kinds : [...kinds, request.kind]} />;
  }
  return (
    <DialogMain>
      <DialogHeader>
        <DialogHeading>
          <DialogTitle>{t("time_off.ask")}</DialogTitle>
        </DialogHeading>
      </DialogHeader>
      <DialogBody>{error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}</DialogBody>
    </DialogMain>
  );
}

/** Asks for time off, or changes a request that still waits or came back. */
export function RequestDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <RequestFormLoader {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
