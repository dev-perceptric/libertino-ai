/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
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
import { useTranslation } from "@plane/i18n";
import type { TDealDetail } from "@plane/types";
// hooks
import { useTeam } from "@/hooks/use-team";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";

const dealService = new DealService();

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  isOpen: boolean;
  onSaved: (deal: TDealDetail) => void;
  onClose: () => void;
};

const PeopleForm = observer(function PeopleForm(props: Omit<Props, "isOpen">) {
  const { workspaceSlug, deal, onSaved, onClose } = props;
  // states
  const [picked, setPicked] = useState<readonly string[]>(() => deal.people.map(({ id }) => id));
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const team = useTeam();
  const { t } = useTranslation();
  // Someone who left the team stays in the list, so they can be taken off
  const former = deal.people.filter(({ id }) => !team.some((member) => member.id === id));
  const people = [...team, ...former].filter(({ id }) => id !== deal.owner?.id);

  const handleSave = async (): Promise<void> => {
    setIsSaving(true);
    try {
      onSaved(await dealService.setPeople(workspaceSlug, deal.id, [...picked]));
      onClose();
    } catch (saveError) {
      setError((saveError as TAnswerError).error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <>
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("deals.people.title")}</DialogTitle>
            <DialogDescription>{t("deals.people.description")}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-3">
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
            {people.map(({ id, name }) => (
              <CheckboxField
                key={id}
                size="lg"
                label={name}
                checked={picked.includes(id)}
                onCheckedChange={(checked) => {
                  setPicked((current) => (checked ? [...current, id] : current.filter((one) => one !== id)));
                  setError(undefined);
                }}
              />
            ))}
            {!people.length && <p className="text-body-sm-regular text-tertiary">{t("deals.people.none")}</p>}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSaving}
          onClick={() => void handleSave()}
        />
      </DialogActions>
    </>
  );
});

/** Who else works on a deal. They can open it, write notes and tick their own steps. */
export function PeopleDialog(props: Props) {
  const { isOpen, onClose, ...form } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <PeopleForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
