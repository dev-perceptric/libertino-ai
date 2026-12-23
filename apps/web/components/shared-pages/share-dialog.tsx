/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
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

function ClientRow(props: Omit<Props, "isOpen" | "onClose" | "data"> & { client: TProjectClient; share?: TPageShare }) {
  const { workspaceSlug, projectId, pageId, client, share, onChanged } = props;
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
      <SwitchField
        switchSize="sm"
        size="lg"
        label={client.name}
        description={client.people ? undefined : t("shared_pages.share.nobody_joined", { client: client.name })}
        checked={Boolean(share)}
        disabled={isSaving}
        onCheckedChange={(checked) => (checked ? void handleShare() : setIsStopping(true))}
      />
      {share && (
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
