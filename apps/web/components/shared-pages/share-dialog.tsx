/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPageShare, TPageShares, TProjectClient } from "@plane/types";
// components
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { sharedPagesService } from "@/hooks/use-shared-pages";

type Props = {
  isOpen: boolean;
  workspaceSlug: string;
  projectId: string;
  pageId: string;
  data: TPageShares;
  onClose: () => void;
  /** Resolves once the new answer is on screen. */
  onChanged: () => Promise<void>;
};

type TClientRowProps = Omit<Props, "isOpen" | "onClose" | "data"> & {
  client: Pick<TProjectClient, "id" | "name"> & Partial<TProjectClient>;
  share?: TPageShare;
  /** Not in the project anymore. All that's left is to stop the share. */
  hasLeft?: boolean;
};

function ClientRow(props: TClientRowProps) {
  const { workspaceSlug, projectId, pageId, client, share, hasLeft, onChanged } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  // hooks
  const { t } = useTranslation();

  const save = async (change: () => Promise<unknown>) => {
    setIsSaving(true);
    try {
      await change();
    } catch (error) {
      showTimeError(t("shared_pages.share.not_saved"), error, t("client_portal.common.try_again"));
    }
    try {
      // After a refusal too: someone else may have changed it first
      await onChanged();
    } finally {
      setIsSaving(false);
    }
  };

  const handleShare = () =>
    save(async () => {
      await sharedPagesService.share(workspaceSlug, projectId, pageId, client.id);
      setToast({
        type: "success",
        title: t("shared_pages.share.shared", { client: client.name }),
        message: t("shared_pages.share.shared_message"),
      });
    });

  const handleStop = async () => {
    if (share) await save(() => sharedPagesService.stop(workspaceSlug, projectId, pageId, share.id));
    setIsStopping(false);
  };

  return (
    <li className="flex flex-col gap-3 py-3.5">
      {hasLeft ? (
        <div className="flex items-start justify-between gap-3 px-2">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-body-sm-medium break-words text-primary">{client.name}</p>
            <p className="text-body-xs-regular text-tertiary">{t("shared_pages.share.left_project")}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("shared_pages.stop.action")}
            disabled={isSaving}
            onClick={() => setIsStopping(true)}
          />
        </div>
      ) : (
        <SwitchField
          switchSize="sm"
          size="lg"
          label={client.name}
          description={client.people ? undefined : t("shared_pages.share.nobody_joined", { client: client.name })}
          checked={Boolean(share)}
          disabled={isSaving}
          onCheckedChange={(checked) => (checked ? void handleShare() : setIsStopping(true))}
        />
      )}
      {share && !hasLeft && (
        <CheckboxField
          size="lg"
          name={`can_comment_${share.id}`}
          label={t("shared_pages.share.can_comment")}
          checked={share.can_comment}
          disabled={isSaving}
          onCheckedChange={(checked) =>
            void save(() => sharedPagesService.setCanComment(workspaceSlug, projectId, pageId, share.id, checked))
          }
        />
      )}
      {share && (
        <Collapsible trigger={t("record_activity.title")}>
          <RecordActivityList
            workspaceSlug={workspaceSlug}
            recordType="page_share"
            recordId={share.id}
            fieldLabel={(field) => (field === "can_comment" ? t("shared_pages.share.can_comment") : field)}
          />
        </Collapsible>
      )}
      <ConfirmDialog
        isOpen={isStopping}
        handleClose={() => setIsStopping(false)}
        handleSubmit={handleStop}
        isSubmitting={isSaving}
        title={t("shared_pages.stop.title", { client: client.name })}
        content={t("shared_pages.stop.text", { client: client.name })}
        primaryButtonText={{ default: t("shared_pages.stop.action"), loading: t("shared_pages.stop.action") }}
        secondaryButtonText={t("time.form.cancel")}
      />
    </li>
  );
}

/** Which clients read this page in their portal. Every switch counts right away. */
export function SharePageDialog(props: Props) {
  const { isOpen, data, onClose, ...rowProps } = props;
  // hooks
  const { t } = useTranslation();
  // derived values
  const sharesOfOthers = data.shares.filter(({ company_id }) => !data.clients.some(({ id }) => id === company_id));

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("shared_pages.share.title")}</DialogTitle>
              <DialogDescription>
                {t(data.is_private ? "shared_pages.share.private" : "shared_pages.share.description")}
              </DialogDescription>
            </DialogHeading>
          </DialogHeader>
          {!data.is_private && (
            <DialogBody tabIndex={0}>
              <ul className="flex flex-col divide-y divide-subtle">
                {data.clients.map((client) => (
                  <ClientRow
                    key={client.id}
                    {...rowProps}
                    client={client}
                    share={data.shares.find(({ company_id }) => company_id === client.id)}
                  />
                ))}
                {sharesOfOthers.map((share) => (
                  <ClientRow
                    key={share.company_id}
                    {...rowProps}
                    client={{ id: share.company_id, name: share.company_name }}
                    share={share}
                    hasLeft
                  />
                ))}
              </ul>
            </DialogBody>
          )}
        </DialogMain>
        <DialogActions>
          <Button variant="secondary" size="md" stretch="auto" label={t("close")} onClick={onClose} />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
