/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffRequestDetail } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showErrorToast } from "@/components/client-portal/team/helper";
import { PersonLabel } from "@/components/common/person-label";
import { useDates } from "@/components/project-overview/helper";
// hooks
import { useUser } from "@/hooks/store/user";
import { useTimeOffRequest } from "@/hooks/use-time-off";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { AwayToo } from "./away-too";
import { BookedInDays } from "./booked-in-days";
import { CancelDialog } from "./cancel-dialog";
import { DecideButtons } from "./decide-buttons";
import { FileField } from "./file-field";
import { STATE_BADGES, useAmount, useDays, useHalfDays, useKindName } from "./helper";
import { KindIcon } from "./kind-icon";
import { RequestDialog } from "./request-dialog";
import { RequestHistory } from "./request-history";
import { useReloadAll } from "./use-reload";
import { useUploadFile } from "./use-upload-file";
import { WorkInDays } from "./work-in-days";

const timeOffService = new TimeOffService();

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption-md-regular text-tertiary">{label}</dt>
      <dd className="min-w-0 text-body-xs-regular break-words text-primary">{children}</dd>
    </div>
  );
}

const RequestDetail = observer(function RequestDetail(props: {
  workspaceSlug: string;
  request: TTimeOffRequestDetail;
}) {
  const { workspaceSlug, request } = props;
  // states
  const [open, setOpen] = useState<"change" | "cancel" | undefined>();
  const [busy, setBusy] = useState<"withdraw" | "file" | undefined>();
  // store hooks
  const { data: currentUser } = useUser();
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const uploadFile = useUploadFile(workspaceSlug);
  const getAmount = useAmount();
  const getHalfDays = useHalfDays();
  const { formatDays, formatDay } = useDays();
  const { formatAgo } = useDates();
  const { t } = useTranslation();
  // derived values
  const { can, kind, person, answer, years } = request;
  const isOwn = person.id === currentUser?.id;
  const isOneYear = years.length === 1;
  // "I'm back" on top of their page ends these
  const canCancel = can.cancel && !(isOwn && request.last_day === null);
  const marks = [
    ...(request.asked_afterwards && request.approved_as !== "added" ? [t("time_off.marks.afterwards")] : []),
    ...(request.added_by ? [t("time_off.marks.added_by", { name: request.added_by })] : []),
    ...(request.approved_as === "alone" ? [t("time_off.marks.alone")] : []),
    ...(request.approved_as === "no_need" ? [t("time_off.marks.no_need")] : []),
  ];

  const run = async (name: "withdraw" | "file", action: () => Promise<unknown>, title: string) => {
    setBusy(name);
    try {
      await action();
      setToast({ type: "success", title });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setBusy(undefined);
    }
  };

  const handleFile = async (file: File) => {
    setBusy("file");
    await uploadFile(request.id, file, t("client_portal.files.upload_failed"));
    setBusy(undefined);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        {!isOwn && <PersonLabel name={person.name} avatarUrl={person.avatar_url} />}
        <span className="flex">
          <Badge variant={STATE_BADGES[request.state]} size="sm" label={t(`time_off.states.${request.state}`)} />
        </span>
        {marks.map((mark) => (
          <p key={mark} className="text-body-xs-regular break-words text-secondary">
            {mark}
          </p>
        ))}
      </div>
      <dl className="flex flex-col gap-3">
        <Fact label={t("time_off.card.takes")}>
          {getAmount(request.amount, kind.unit)}
          {getHalfDays(request).map((text) => (
            <span key={text} className="block text-tertiary">
              {text}
            </span>
          ))}
        </Fact>
        {years.map((year) => (
          <Fact
            key={year.first_day}
            label={
              isOneYear
                ? t("time_off.card.left_after")
                : t("time_off.panel.left_after_year", { days: formatDays(year) })
            }
          >
            {year.over > 0 ? (
              <span className="text-warning-primary">
                {t("time_off.sums.over", { amount: getAmount(year.over, kind.unit) })}
              </span>
            ) : (
              getAmount(year.left_after, kind.unit)
            )}
          </Fact>
        ))}
        {request.state === "waiting" && request.waits_for.length > 0 && (
          <Fact label={t("time_off.panel.waits_for")}>{request.waits_for.join(", ")}</Fact>
        )}
        <Fact label={t("time_off.panel.asked")}>{formatAgo(request.asked_at)}</Fact>
        {answer && (
          <Fact label={t("time_off.panel.answer")}>
            {t(answer.by ? "time_off.answer.by" : "time_off.answer.on", {
              name: answer.by,
              day: formatDay(answer.at.slice(0, 10)),
            })}
            {answer.note && <span className="mt-1 block whitespace-pre-line">{answer.note}</span>}
          </Fact>
        )}
        {request.note && (
          <Fact label={t("time_off.form.note")}>
            <span className="whitespace-pre-line">{request.note}</span>
          </Fact>
        )}
      </dl>
      {(request.file || can.add_file) && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-caption-md-regular text-tertiary">{t("time_off.fields.file")}</h3>
          <FileField
            file={request.file}
            href={request.file ? timeOffService.getFileUrl(workspaceSlug, request.id) : undefined}
            label={t("time_off.file.add")}
            isBusy={busy === "file"}
            onPick={can.add_file ? (file) => void handleFile(file) : undefined}
            onRemove={
              can.add_file
                ? () =>
                    void run(
                      "file",
                      () => timeOffService.removeFile(workspaceSlug, request.id),
                      t("time_off.file.removed")
                    )
                : undefined
            }
          />
        </section>
      )}
      <BookedInDays workspaceSlug={workspaceSlug} personId={request.person.id} booked={request.booked} />
      <WorkInDays workspaceSlug={workspaceSlug} work={request.work} showsReminders={request.state === "approved"} />
      <AwayToo people={request.away_too} />
      {request.approval_id && <DecideButtons workspaceSlug={workspaceSlug} request={request} />}
      {(can.change || can.withdraw || canCancel) && (
        <div className="flex flex-wrap gap-2">
          {can.change && (
            <Button
              variant={request.state === "sent_back" ? "primary" : "secondary"}
              size="lg"
              stretch="auto"
              label={t(request.state === "sent_back" ? "time_off.mine.send_again" : "time_off.panel.change")}
              onClick={() => setOpen("change")}
            />
          )}
          {can.withdraw && (
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("time_off.panel.withdraw")}
              loading={busy === "withdraw"}
              onClick={() =>
                void run(
                  "withdraw",
                  () => timeOffService.withdraw(workspaceSlug, request.id),
                  t("time_off.panel.withdrawn")
                )
              }
            />
          )}
          {canCancel && (
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("time_off.cancel.action")}
              onClick={() => setOpen("cancel")}
            />
          )}
        </div>
      )}
      <RequestHistory workspaceSlug={workspaceSlug} requestId={request.id} />
      <RequestDialog
        workspaceSlug={workspaceSlug}
        request={request}
        isOpen={open === "change"}
        onClose={() => setOpen(undefined)}
      />
      <CancelDialog
        workspaceSlug={workspaceSlug}
        request={request}
        isOwn={isOwn}
        isOpen={open === "cancel"}
        onClose={() => setOpen(undefined)}
      />
    </div>
  );
});

type Props = {
  workspaceSlug: string;
  /** The open one. Without it, the panel is closed. */
  requestId: string | undefined;
  onClose: () => void;
};

/** One request next to the list: what it is, who said what, and what the reader can do. */
export function RequestPanel(props: Props) {
  const { workspaceSlug, requestId, onClose } = props;
  // hooks
  const { data: request, error, mutate } = useTimeOffRequest(workspaceSlug, requestId);
  const { formatDays } = useDays();
  const getName = useKindName();
  const { t } = useTranslation();
  // The server says it in an `error` of its own. Without one, the answer never came
  const isGone = Boolean((error as { error?: string } | undefined)?.error);

  const renderBody = () => {
    if (request) return <RequestDetail key={request.id} workspaceSlug={workspaceSlug} request={request} />;
    if (isGone)
      return (
        <EmptyStateCompact
          assetKey="no-access"
          title={t("time_off.panel.gone_title")}
          description={t("time_off.panel.gone_description")}
          rootClassName="py-10"
        />
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <Drawer
      open={Boolean(requestId)}
      modal
      swipeDirection="right"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerPanel variant="overlay" backdrop side="end" size="sm">
        <DrawerHeader>
          <div className="flex min-w-0 items-center gap-2">
            {request && <KindIcon kind={request.kind} />}
            <div className="flex min-w-0 flex-col">
              <DrawerTitle>{request ? formatDays(request) : t("time_off.title")}</DrawerTitle>
              {request && <span className="text-body-xs-regular text-tertiary">{getName(request.kind)}</span>}
            </div>
          </div>
          <DrawerHeaderActions side="end">
            <DrawerClose
              render={
                <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
              }
            />
          </DrawerHeaderActions>
        </DrawerHeader>
        <DrawerBody>{renderBody()}</DrawerBody>
      </DrawerPanel>
    </Drawer>
  );
}
