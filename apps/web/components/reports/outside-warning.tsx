/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";

type Props = {
  /** Who gets the numbers without being on the team. None: nothing to ask. */
  emails: string[] | undefined;
  isSending: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

/** An email can't be taken back, so this asks before numbers leave the team. */
export function OutsideWarning(props: Props) {
  const { emails, isSending, onClose, onConfirm } = props;
  const { t } = useTranslation();

  return (
    <ConfirmDialog
      variant="warning"
      isOpen={Boolean(emails)}
      title={t("reports.send.outside_title")}
      content={t("reports.send.outside_description", { emails: emails?.join(", ") ?? "" })}
      primaryButtonText={{ loading: t("reports.send.outside_action"), default: t("reports.send.outside_action") }}
      secondaryButtonText={t("reports.send.outside_back")}
      isSubmitting={isSending}
      handleClose={onClose}
      handleSubmit={onConfirm}
    />
  );
}
