/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useReloadRules, useWorkItemRepeat } from "@/hooks/use-repeating-work";
// local imports
import { repeatDialog } from "./opener";
import { RepeatForm } from "./repeat-form";

type Props = { workspaceSlug: string; projectId: string; issueId: string; name: string; onSaved?: () => void };

const RepeatContent = observer(function RepeatContent(props: Props) {
  const { workspaceSlug, projectId, issueId, name, onSaved } = props;
  // hooks
  const { t } = useTranslation();
  const { data, error, mutate } = useWorkItemRepeat(workspaceSlug, projectId, issueId);
  const reloadRules = useReloadRules();

  const getBody = () => {
    if (data) {
      const rule = data.results[0];
      return (
        <RepeatForm
          key={rule?.id ?? "new"}
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          issueId={issueId}
          rule={rule}
          onClose={repeatDialog.close}
          onSaved={() => void reloadRules().then(onSaved)}
          onFailed={() => void reloadRules()}
        />
      );
    }
    return (
      <DialogBody tabIndex={0}>
        {error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />}
      </DialogBody>
    );
  };

  return (
    <DialogMain>
      <DialogHeader>
        <DialogHeading>
          <DialogTitle>{t("repeating_work.form.title")}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeading>
      </DialogHeader>
      {getBody()}
    </DialogMain>
  );
});

/** Mounted once, opened from the menus of work items, their sidebar and the project's overview. */
export function RepeatDialog(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { value, isOpen, run } = repeatDialog.useOpened();

  if (!value) return null;
  return (
    <Dialog
      open={isOpen}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) repeatDialog.close();
      }}
    >
      <DialogContent size="sm">
        <RepeatContent key={run} workspaceSlug={workspaceSlug} {...value} />
      </DialogContent>
    </Dialog>
  );
}
