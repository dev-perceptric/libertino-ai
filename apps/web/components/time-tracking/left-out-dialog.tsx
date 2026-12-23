/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TTimeChanged } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";

type Props = {
  changed: number;
  rows: TTimeChanged["left_out"];
  isOpen: boolean;
  onClose: () => void;
};

/** The entries a change left alone, with the reason for each. */
export function LeftOutDialog(props: Props) {
  const { changed, rows, isOpen, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("time_weeks.left_out.title", { count: rows.length })}</DialogTitle>
              {changed > 0 && (
                <DialogDescription>{t("time_weeks.left_out.rest", { count: changed })}</DialogDescription>
              )}
            </DialogHeading>
          </DialogHeader>
          <DialogBody tabIndex={0}>
            <ul className="flex flex-col divide-y divide-subtle">
              {rows.map(({ entry_id, name, date, text }) => (
                <li key={entry_id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
                  {name && (
                    <span className="flex min-w-0 items-baseline justify-between gap-3">
                      <span className="min-w-0 text-body-xs-medium break-words text-primary">{name}</span>
                      {date && (
                        <span className="shrink-0 text-caption-md-regular text-tertiary">{formatDate(date)}</span>
                      )}
                    </span>
                  )}
                  <span className="text-body-xs-regular text-secondary">{text}</span>
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time_weeks.common.close")}
            render={<DialogClose />}
          />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
