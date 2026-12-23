/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TApprovalDecision } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useTimer } from "@/hooks/use-time-tracking";

type Props = {
  workspaceSlug: string;
  count: number;
  busy: TApprovalDecision | undefined;
  onClear: () => void;
  onApprove: () => void;
  onSendBack: () => void;
};

/**
 * Answers for everything that's picked. Stays at the bottom while the list scrolls. The buttons are on the left, because
 * messages show up on the right.
 */
export function DecideBar(props: Props) {
  const { workspaceSlug, count, busy, onClear, onApprove, onSendBack } = props;
  // hooks
  const { timer } = useTimer(workspaceSlug);
  const { t } = useTranslation();

  return (
    <div
      className={cn(
        "sticky bottom-4 flex flex-col gap-3 rounded-lg border border-subtle bg-surface-1 p-3 shadow-raised-200 sm:flex-row sm:items-center",
        // On a phone the timer floats in the corner below
        timer && "max-md:bottom-18"
      )}
    >
      <div className="flex items-center justify-between gap-3 sm:contents">
        <p role="status" className="text-body-xs-medium text-primary">
          {t("approvals.picked", { count })}
        </p>
        <Button
          variant="ghost"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.clear")}
          disabled={Boolean(busy)}
          onClick={onClear}
        />
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2">
        <Button
          variant="secondary"
          size="lg"
          stretch="full"
          label={t("approvals.send_back")}
          loading={busy === "sent_back"}
          disabled={Boolean(busy)}
          onClick={onSendBack}
        />
        <Button
          variant="primary"
          size="lg"
          stretch="full"
          label={t("approvals.approve")}
          loading={busy === "approved"}
          disabled={Boolean(busy)}
          onClick={onApprove}
        />
      </div>
    </div>
  );
}
