/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isEqual } from "lodash-es";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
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
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { CalendarOutline, CloseOutline, LinkOutline, TickOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TMilestone, TMilestoneChange, TMilestonePayload, TMilestoneWorkItem, TProjectClient } from "@plane/types";
// components
import { ColorField, SWATCHES } from "@/components/client-portal/team/accent-color-field";
import { ExistingIssuesListModal } from "@/components/core/modals/existing-issues-list-modal";
import { useDates } from "@/components/project-overview/helper";
import { parseDay, showTimeError, toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { milestonesService } from "@/hooks/use-milestones";
// local imports
import { MilestoneHistory } from "./milestone-history";

const TEAM_ONLY = "team";
/** The server takes this many. */
const MAX_WORK_ITEMS = 200;

type Props = {
  workspaceSlug: string;
  projectId: string;
  clients: TProjectClient[];
  /** Set to change a milestone instead of adding one */
  milestone?: TMilestone;
  onClose: () => void;
  onSaved: () => void;
};

type TMoveStepProps = {
  name: string;
  client: TProjectClient;
  from: string;
  to: string;
  reason: string;
  onReason: (reason: string) => void;
  onBack: () => void;
  onMove: (tellClient: boolean) => Promise<void>;
};

/** A client who saw the old date may want to hear about the new one. */
function MoveStep(props: TMoveStepProps) {
  const { name, client, from, to, reason, onReason, onBack, onMove } = props;
  // refs
  const titleRef = useRef<HTMLHeadingElement>(null);
  // states
  const [busy, setBusy] = useState<"tell" | "silent" | undefined>();
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();

  // The button that led here is gone, so the focus goes to what's new
  useEffect(() => titleRef.current?.focus(), []);

  const handleMove = async (tellClient: boolean) => {
    setBusy(tellClient ? "tell" : "silent");
    await onMove(tellClient);
    setBusy(undefined);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleMove(true);
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle ref={titleRef} tabIndex={-1}>
              {t("project_milestones.move.title", { client: client.name })}
            </DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <p className="text-body-sm-regular break-words text-secondary">
              {t("project_milestones.move.text", { name, from: formatDate(from), to: formatDate(to) })}
            </p>
            <TextAreaField
              size="lg"
              name="reason"
              label={t("project_milestones.move.reason")}
              hint={t("project_milestones.move.reason_hint", { client: client.name })}
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => onReason(e.target.value)}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <div className="flex w-full flex-wrap justify-end gap-2">
          <span className="mr-auto">
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t("project_milestones.move.back")}
              disabled={Boolean(busy)}
              onClick={onBack}
            />
          </span>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("project_milestones.move.silent")}
            loading={busy === "silent"}
            disabled={busy === "tell"}
            onClick={() => void handleMove(false)}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            stretch="auto"
            label={t("project_milestones.move.tell")}
            loading={busy === "tell"}
            disabled={busy === "silent"}
          />
        </div>
      </DialogActions>
    </form>
  );
}

function LinkedWork(props: {
  workspaceSlug: string;
  projectId: string;
  items: TMilestoneWorkItem[];
  onChange: (items: TMilestoneWorkItem[]) => void;
}) {
  const { workspaceSlug, projectId, items, onChange } = props;
  // states
  const [isPicking, setIsPicking] = useState(false);
  // hooks
  const { t } = useTranslation();

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-body-sm-medium text-primary">{t("project_milestones.work")}</legend>
      <p className="text-caption-md-regular text-tertiary">{t("project_milestones.work_hint")}</p>
      {items.length > 0 && (
        <ul className="flex max-h-48 flex-col divide-y divide-subtle overflow-y-auto rounded-lg border border-subtle">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
              <span className="shrink-0 text-caption-md-regular text-tertiary">{item.key}</span>
              <span className="min-w-0 flex-1 truncate text-body-xs-regular text-primary">{item.name}</span>
              {item.is_done && (
                <TickOutline
                  role="img"
                  aria-label={t("project_milestones.done")}
                  className="size-4 text-success-primary"
                />
              )}
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("project_milestones.unlink", { name: item.name })}
                icon={<Icon icon={CloseOutline} />}
                onClick={() => onChange(items.filter(({ id }) => id !== item.id))}
              />
            </li>
          ))}
        </ul>
      )}
      <span className="self-start pt-1">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={LinkOutline} />}
          label={t("project_milestones.link_work")}
          disabled={items.length >= MAX_WORK_ITEMS}
          onClick={() => setIsPicking(true)}
        />
      </span>
      <ExistingIssuesListModal
        workspaceSlug={workspaceSlug}
        projectId={projectId}
        isOpen={isPicking}
        handleClose={() => setIsPicking(false)}
        searchParams={{}}
        shouldHideIssue={(issue) => items.some(({ id }) => id === issue.id)}
        handleOnSubmit={async (picked) =>
          onChange([
            ...items,
            ...picked.map((issue) => ({
              id: issue.id,
              key: `${issue.project__identifier}-${issue.sequence_id}`,
              name: issue.name,
              is_done: issue.state__group === "completed",
            })),
          ])
        }
      />
    </fieldset>
  );
}

const MilestoneForm = observer(function MilestoneForm(props: Props) {
  const { workspaceSlug, projectId, clients, milestone, onClose, onSaved } = props;
  const onlyClient = clients.length === 1 ? clients[0] : undefined;
  const dateErrorId = useId();
  // refs
  const nameRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLFieldSetElement>(null);
  // states
  const [name, setName] = useState(milestone?.name ?? "");
  const [date, setDate] = useState(milestone?.date ?? "");
  const [color, setColor] = useState<string>(milestone?.color ?? SWATCHES[0].value);
  // With more clients in a project, someone has to pick who sees it
  const [companyId, setCompanyId] = useState(milestone ? milestone.company_id : (onlyClient?.id ?? null));
  const [items, setItems] = useState(milestone?.items ?? []);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ name?: string; date?: string }>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isMoving, setIsMoving] = useState(false);
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  // derived values
  const clientToTell =
    milestone?.state === "planned" && milestone.date !== date && milestone.company_id === companyId
      ? clients.find(({ id, people }) => id === companyId && people > 0)
      : undefined;

  /** Only what changed, so nobody's change from a minute ago is undone. */
  const getChanges = (payload: TMilestonePayload): TMilestoneChange => {
    if (!milestone) return payload;
    const before: TMilestonePayload = { ...milestone, work_item_ids: milestone.items.map(({ id }) => id) };
    const fields = ["name", "date", "color", "company_id", "work_item_ids"] as const;
    return Object.fromEntries(
      fields.filter((field) => !isEqual(payload[field], before[field])).map((field) => [field, payload[field]])
    );
  };

  const save = async (tellClient = false) => {
    const payload: TMilestonePayload = {
      name: name.trim(),
      date,
      color,
      company_id: companyId,
      work_item_ids: items.map(({ id }) => id),
    };
    try {
      if (milestone) {
        const changes = { ...getChanges(payload), ...(tellClient ? { tell_client: true, reason: reason.trim() } : {}) };
        const { told } = await milestonesService.change(workspaceSlug, projectId, milestone.id, changes);
        if (told && clientToTell)
          setToast({
            type: "success",
            title: t("project_milestones.move.moved", { name: payload.name }),
            message: t("project_milestones.move.told", { count: told, client: clientToTell.name }),
          });
      } else await milestonesService.add(workspaceSlug, projectId, payload);
      onSaved();
      onClose();
    } catch (error) {
      showTimeError(t("project_milestones.save_error"), error, t("client_portal.common.try_again"));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const missing = {
      name: name.trim() ? undefined : t("project_milestones.name_required"),
      date: date ? undefined : t("project_milestones.date_required"),
    };
    setErrors(missing);
    if (missing.name) nameRef.current?.focus();
    else if (missing.date) dateRef.current?.querySelector("button")?.focus();
    if (missing.name || missing.date) return;
    if (clientToTell) {
      setIsMoving(true);
      return;
    }
    setIsSaving(true);
    await save();
    setIsSaving(false);
  };

  if (isMoving && milestone && clientToTell)
    return (
      <MoveStep
        name={name.trim()}
        client={clientToTell}
        from={milestone.date}
        to={date}
        reason={reason}
        onReason={setReason}
        onBack={() => setIsMoving(false)}
        onMove={save}
      />
    );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(milestone ? "project_milestones.edit" : "project_milestones.add")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <InputField
              ref={nameRef}
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("project_milestones.name")}
              placeholder={t("project_milestones.name_placeholder")}
              maxLength={120}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors({ ...errors, name: undefined });
              }}
            />
            <fieldset ref={dateRef} aria-describedby={errors.date ? dateErrorId : undefined} className="flex flex-col">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("project_milestones.date")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={date ? parseDay(date) : null}
                onChange={(day) => {
                  if (!day) return;
                  setDate(toPayloadDate(day));
                  setErrors({ ...errors, date: undefined });
                }}
                placeholder={t("project_milestones.date_placeholder")}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
              {errors.date && (
                <p id={dateErrorId} role="alert" className="mt-1.5 text-caption-md-regular text-danger-primary">
                  {errors.date}
                </p>
              )}
            </fieldset>
            <ColorField label={t("project_milestones.color")} colors={SWATCHES} value={color} onChange={setColor} />
            {onlyClient ? (
              <CheckboxField
                size="lg"
                name="is_shared"
                label={t("project_milestones.share_one", { client: onlyClient.name })}
                description={t("project_milestones.share_hint")}
                checked={companyId === onlyClient.id}
                onCheckedChange={(checked) => setCompanyId(checked ? onlyClient.id : null)}
              />
            ) : (
              clients.length > 1 && (
                <SelectField
                  size="lg"
                  label={t("project_milestones.share_label")}
                  hint={companyId ? t("project_milestones.share_hint") : undefined}
                  options={[
                    { value: TEAM_ONLY, label: t("project_milestones.team_only") },
                    ...clients.map((client) => ({ value: client.id, label: client.name })),
                  ]}
                  value={companyId ?? TEAM_ONLY}
                  onValueChange={(value) => setCompanyId(!value || value === TEAM_ONLY ? null : value)}
                />
              )
            )}
            <LinkedWork workspaceSlug={workspaceSlug} projectId={projectId} items={items} onChange={setItems} />
            {milestone && <MilestoneHistory workspaceSlug={workspaceSlug} milestoneId={milestone.id} />}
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
          label={t(milestone ? "project_milestones.save" : "project_milestones.add")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** A date with a name, who sees it, and the work behind it. */
export function MilestoneDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <MilestoneForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
