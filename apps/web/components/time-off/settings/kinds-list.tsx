/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  ArchiveOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  RestoreOutline,
} from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffKindSettings } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useAmount, useDays, useKindName } from "../helper";
import { KindIcon } from "../kind-icon";
import { useReloadAll } from "../use-reload";
import { KindDialog } from "./kind-dialog";

const timeOffService = new TimeOffService();

type TOpen = { name: "edit" | "archive" | "delete"; kind: TTimeOffKindSettings };

type Props = {
  workspaceSlug: string;
  kinds: TTimeOffKindSettings[];
  /** The first day of the next year, when another number can start. */
  nextYear: string;
};

/** Every kind of time off with its rules in a few words. */
export function KindsList(props: Props) {
  const { workspaceSlug, kinds, nextYear } = props;
  // states
  const [open, setOpen] = useState<TOpen | "add" | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const reload = useReloadAll(workspaceSlug);
  const getName = useKindName();
  const getAmount = useAmount();
  const { formatDay } = useDays();
  const { t } = useTranslation();
  // derived values
  const inUse = kinds.filter(({ is_archived }) => !is_archived);
  const archived = kinds.filter(({ is_archived }) => is_archived);
  const opened = typeof open === "object" ? open : undefined;

  const getFacts = (kind: TTimeOffKindSettings) => [
    ...(kind.type === "remote"
      ? [t("time_off.kinds.works")]
      : [t(kind.is_paid ? "time_off.kinds.paid" : "time_off.kinds.unpaid")]),
    ...(kind.has_limit && kind.per_year !== null
      ? [t("time_off.kinds.per_year", { amount: getAmount(kind.per_year, kind.unit) })]
      : []),
    ...(kind.next_per_year !== null && kind.next_from
      ? [
          t("time_off.kinds.from", {
            amount: getAmount(kind.next_per_year, kind.unit),
            day: formatDay(kind.next_from),
          }),
        ]
      : []),
    ...(kind.needs_approval ? [t("time_off.kinds.needs_yes")] : []),
  ];

  const run = async (action: () => Promise<unknown>, title: string) => {
    setIsSaving(true);
    try {
      await action();
      setToast({ type: "success", title });
      setOpen(undefined);
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  const renderKind = (kind: TTimeOffKindSettings) => (
    <li key={kind.id} className="flex items-center gap-3 px-4 py-3">
      <KindIcon kind={kind} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-body-sm-medium break-words text-primary">{getName(kind)}</span>
        <span className="text-body-xs-regular break-words text-tertiary">{getFacts(kind).join(" · ")}</span>
      </div>
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              variant="ghost"
              size="md"
              aria-label={`${t("aria_labels.common.more_actions")}: ${getName(kind)}`}
              icon={<Icon icon={MoreHorizontalOutline} />}
            />
          }
        />
        <MenuContent side="bottom" align="end">
          {kind.is_archived ? (
            <MenuItem
              icon={<Icon icon={RestoreOutline} />}
              label={t("time_off.kinds.restore")}
              onClick={() =>
                void run(
                  () => timeOffService.updateKind(workspaceSlug, kind.id, { is_archived: false }),
                  t("time_off.kinds.restored", { name: getName(kind) })
                )
              }
            />
          ) : (
            <>
              <MenuItem
                icon={<Icon icon={EditOutline} />}
                label={t("time_off.panel.change")}
                onClick={() => setOpen({ name: "edit", kind })}
              />
              <MenuItem
                icon={<Icon icon={ArchiveOutline} />}
                label={t("time_off.kinds.archive")}
                onClick={() => setOpen({ name: "archive", kind })}
              />
            </>
          )}
          {!kind.is_used && !kind.preset && (
            <MenuItem
              variant="danger"
              icon={<Icon icon={DeleteOutline} />}
              label={t("client_portal.files.remove", { name: getName(kind) })}
              onClick={() => setOpen({ name: "delete", kind })}
            />
          )}
        </MenuContent>
      </Menu>
    </li>
  );

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">{inUse.map(renderKind)}</ul>
      <span className="self-start">
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("time_off.kinds.add")}
          onClick={() => setOpen("add")}
        />
      </span>
      {archived.length > 0 && (
        <Collapsible trigger={t("time_off.kinds.archived")}>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {archived.map(renderKind)}
          </ul>
        </Collapsible>
      )}
      <KindDialog
        workspaceSlug={workspaceSlug}
        kind={opened?.name === "edit" ? opened.kind : undefined}
        nextYear={nextYear}
        isOpen={open === "add" || opened?.name === "edit"}
        onClose={() => setOpen(undefined)}
      />
      {opened && (
        <>
          <ConfirmDialog
            isOpen={opened.name === "archive"}
            variant="warning"
            title={t("time_off.kinds.archive_title", { name: getName(opened.kind) })}
            content={t("time_off.kinds.archive_description")}
            primaryButtonText={{ loading: t("time_off.kinds.archive"), default: t("time_off.kinds.archive") }}
            isSubmitting={isSaving}
            handleClose={() => setOpen(undefined)}
            handleSubmit={() =>
              run(
                () => timeOffService.updateKind(workspaceSlug, opened.kind.id, { is_archived: true }),
                t("time_off.kinds.archived_done", { name: getName(opened.kind) })
              )
            }
          />
          <ConfirmDialog
            isOpen={opened.name === "delete"}
            title={t("time_off.kinds.delete_title", { name: getName(opened.kind) })}
            content={t("time_off.kinds.delete_description")}
            isSubmitting={isSaving}
            handleClose={() => setOpen(undefined)}
            handleSubmit={() =>
              run(
                () => timeOffService.removeKind(workspaceSlug, opened.kind.id),
                t("time_off.kinds.deleted", { name: getName(opened.kind) })
              )
            }
          />
        </>
      )}
    </div>
  );
}
