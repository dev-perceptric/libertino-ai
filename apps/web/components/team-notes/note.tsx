/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { DeleteOutline, EditOutline, MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TTimelineNote } from "@plane/types";
import { getFileURL } from "@plane/utils";
// components
import { ClientFileRow } from "@/components/client-portal/common/file-row";
import { LiteTextEditor } from "@/components/editor/lite-text";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useReloadDeals } from "@/hooks/use-deals";
import { useReloadTimelines } from "@/hooks/use-team-notes";
// services
import { TeamNoteService } from "@/services/team-note.service";
// local imports
import { NoteEditor } from "./note-editor";
import { Moment } from "./moment";

const teamNoteService = new TeamNoteService();

type Props = {
  workspaceSlug: string;
  row: TTimelineNote;
  /** Where the list isn't about one deal, a note says which one it's about. */
  showsDeal: boolean;
};

/** What someone on the team wrote. */
export const TeamNote = observer(function TeamNote(props: Props) {
  const { workspaceSlug, row, showsDeal } = props;
  const { note, by } = row;
  // states
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  // store hooks
  const { getWorkspaceBySlug } = useWorkspace();
  // hooks
  const reload = useReloadTimelines();
  const reloadDeals = useReloadDeals();
  const { t } = useTranslation();
  // derived values
  const name = by?.name ?? t("team_notes.former");

  const handleDelete = async (): Promise<void> => {
    setIsBusy(true);
    try {
      await teamNoteService.remove(workspaceSlug, note.id);
      setIsDeleting(false);
    } catch (error) {
      showTimeError(t("team_notes.not_deleted"), error, t("client_portal.common.try_again"));
    }
    void reload();
    setIsBusy(false);
  };

  return (
    <li className="flex gap-3 py-4">
      <span aria-hidden="true" className="shrink-0">
        <Avatar size="sm" src={getFileURL(by?.avatar_url ?? "")} alt="" fallback={name.charAt(0)} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-h-6 items-start justify-between gap-2">
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-body-xs-medium break-words text-primary">{name}</span>
            {showsDeal && note.deal && (
              <Link
                href={`/${workspaceSlug}/deals/${note.deal.id}/`}
                className="text-body-xs-regular break-words text-secondary hover:underline"
              >
                {note.deal.name}
              </Link>
            )}
            <Moment at={row.at} />
            {note.is_edited && (
              <span className="text-caption-md-regular text-tertiary">{t("team_notes.edited")}</span>
            )}
          </p>
          {(note.can_edit || note.can_delete) && !isEditing && (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="sm"
                    aria-label={t("aria_labels.common.more_actions")}
                    icon={<Icon icon={MoreHorizontalOutline} />}
                  />
                }
              />
              <MenuContent side="bottom" align="end">
                {note.can_edit && (
                  <MenuItem
                    icon={<Icon icon={EditOutline} />}
                    label={t("team_notes.edit")}
                    onClick={() => setIsEditing(true)}
                  />
                )}
                {note.can_delete && (
                  <MenuItem
                    icon={<Icon icon={DeleteOutline} />}
                    label={t("team_notes.delete")}
                    onClick={() => setIsDeleting(true)}
                  />
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
        {isEditing ? (
          <NoteEditor
            workspaceSlug={workspaceSlug}
            id={note.id}
            note={note}
            onSave={async (data) => {
              await teamNoteService.update(workspaceSlug, note.id, data);
              // Someone may have been added to the deal along the way
              await (data.add_ids?.length ? reloadDeals() : reload());
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          <>
            <LiteTextEditor
              // The editor keeps its first text, so a changed note is another one
              key={note.html}
              editable={false}
              id={`note_read_${note.id}`}
              workspaceId={getWorkspaceBySlug(workspaceSlug)?.id ?? ""}
              workspaceSlug={workspaceSlug}
              initialValue={note.html}
              containerClassName="!py-0 !px-0"
              parentClassName="border-none"
            />
            {note.files.length > 0 && (
              <div className="flex flex-col gap-2 sm:max-w-md">
                {note.files.map((file) => (
                  <ClientFileRow
                    key={file.id}
                    file={file}
                    href={teamNoteService.getFileUrl(workspaceSlug, file.id)}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={isDeleting}
        title={t("team_notes.delete_title")}
        content={t("team_notes.delete_text")}
        primaryButtonText={{ loading: t("team_notes.delete"), default: t("team_notes.delete") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setIsDeleting(false)}
        handleSubmit={handleDelete}
      />
    </li>
  );
});
