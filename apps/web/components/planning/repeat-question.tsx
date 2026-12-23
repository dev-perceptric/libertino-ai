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
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TBookingScope } from "@plane/types";

const SCOPES: readonly TBookingScope[] = ["one", "later", "all"];

type Props = {
  isOpen: boolean;
  /** Null when they'd rather leave it. */
  onAnswer: (scope: TBookingScope | null) => void;
};

/** A booking that repeats: which ones change along? */
export function RepeatQuestion(props: Props) {
  const { isOpen, onAnswer } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onAnswer(null)}>
      <DialogContent size="xs">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("planning.series.title")}</DialogTitle>
              <DialogDescription>{t("planning.series.about")}</DialogDescription>
            </DialogHeading>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-2 pb-1">
              {SCOPES.map((scope) => (
                <Button
                  key={scope}
                  variant="secondary"
                  size="lg"
                  stretch="full"
                  label={t(`planning.series.${scope}`)}
                  onClick={() => onAnswer(scope)}
                />
              ))}
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          <Button
            variant="ghost"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.cancel")}
            onClick={() => onAnswer(null)}
          />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
