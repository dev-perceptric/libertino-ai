/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// hooks
import { useTimer } from "@/hooks/use-time-tracking";

type Props = {
  workspaceSlug: string;
  count: number;
  onMove: () => void;
  /** Missing for someone who only books themselves. */
  onHandOver?: () => void;
  onDelete: () => void;
  onClear: () => void;
};

/** What you can do with the picked bookings. It stays at the bottom of the board. */
export function SelectionBar(props: Props) {
  const { workspaceSlug, count, onMove, onHandOver, onDelete, onClear } = props;
  // hooks
  const { timer } = useTimer(workspaceSlug);
  const { t } = useTranslation();

  return (
    <div
      className={cn(
        "absolute bottom-4 left-4 z-30 flex flex-wrap items-center gap-2 rounded-lg border border-subtle bg-surface-1 p-2 pl-4 shadow-raised-200 max-md:right-4",
        // On a phone the timer floats in the corner below
        timer && "max-md:bottom-18"
      )}
    >
      <p role="status" className="mr-2 text-body-xs-medium text-primary">
        {t("planning.change.picked", { count })}
      </p>
      <Button variant="secondary" size="md" stretch="auto" label={t("planning.change.move")} onClick={onMove} />
      {onHandOver && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("planning.change.hand_over")}
          onClick={onHandOver}
        />
      )}
      <Button
        variant="danger-outline"
        size="md"
        stretch="auto"
        label={t("planning.change.delete")}
        onClick={onDelete}
      />
      <Button variant="ghost" size="md" stretch="auto" label={t("client_portal.common.clear")} onClick={onClear} />
    </div>
  );
}
