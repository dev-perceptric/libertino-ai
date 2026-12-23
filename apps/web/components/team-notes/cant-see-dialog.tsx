/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TCantSee } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

type Props = {
  /** Who was mentioned and can't open the deal. Nothing: the dialog is closed. */
  people: TCantSee["people"] | undefined;
  isSaving: boolean;
  /** Saves the note, and adds these people to the deal */
  onAnswer: (addIds: string[]) => void;
  onClose: () => void;
};

/** A note mentions someone who can't open the deal, so they'd get a message that leads nowhere. */
export function CantSeeDialog(props: Props) {
  const { people, isSaving, onAnswer, onClose } = props;
  // The words stay while the dialog closes
  const [last, setLast] = useState(people);
  // hooks
  const { t, currentLocale } = useTranslation();

  useEffect(() => {
    if (people) setLast(people);
  }, [people]);

  if (!last) return null;
  const list = new Intl.ListFormat(getIntlLocale(currentLocale), { type: "conjunction" });
  const getNames = (some: TCantSee["people"]): string => list.format(some.map(({ name }) => name));
  const addable = last.filter(({ can_be_added }) => can_be_added);
  const others = last.filter(({ can_be_added }) => !can_be_added);

  return (
    <Dialog
      open={Boolean(people)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("team_notes.cant_see.title", { names: getNames(last), count: last.length })}</DialogTitle>
            </DialogHeading>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-2 text-body-sm-regular text-secondary">
              {addable.length > 0 && <p>{t("team_notes.cant_see.can_add", { names: getNames(addable) })}</p>}
              {others.length > 0 && <p>{t("team_notes.cant_see.no_amounts", { names: getNames(others) })}</p>}
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          {/* On a phone the two don't fit next to each other in every language */}
          <div className="flex min-w-0 flex-wrap justify-end gap-3">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("team_notes.cant_see.save_without")}
              disabled={isSaving}
              onClick={() => onAnswer([])}
            />
            {addable.length > 0 && (
              <Button
                variant="primary"
                size="md"
                stretch="auto"
                label={t("team_notes.cant_see.add")}
                loading={isSaving}
                onClick={() => onAnswer(addable.map(({ id }) => id))}
              />
            )}
          </div>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
