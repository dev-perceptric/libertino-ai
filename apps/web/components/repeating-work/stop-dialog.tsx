/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";

type Props = { name: string; isOpen: boolean; isSubmitting: boolean; onClose: () => void; onStop: () => Promise<void> };

/** Asks before a work item stops repeating. */
export function StopDialog(props: Props) {
  const { name, isOpen, isSubmitting, onClose, onStop } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      isOpen={isOpen}
      handleClose={onClose}
      handleSubmit={onStop}
      isSubmitting={isSubmitting}
      title={t("repeating_work.stop_title")}
      content={t("repeating_work.stop_description", { name })}
      primaryButtonText={{ loading: t("repeating_work.action.stop"), default: t("repeating_work.action.stop") }}
    />
  );
}
