/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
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
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useLostReasons, useReloadDeals } from "@/hooks/use-deals";
import { useDealProposals } from "@/hooks/use-proposals";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import { useDealNames } from "../helper";
import { loseDialog } from "../opener";

const dealService = new DealService();

const MAX_NOTE = 1000;

const LoseForm = observer(function LoseForm(props: { workspaceSlug: string; deal: { id: string; name: string } }) {
  const { workspaceSlug, deal } = props;
  // states
  const [reasonId, setReasonId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data, error: loadError, mutate } = useLostReasons(workspaceSlug);
  const { data: proposals } = useDealProposals(workspaceSlug, deal.id);
  const reload = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();
  // derived values
  const waiting = proposals?.versions.find(({ state }) => state === "sent");
  const reasons = data?.reasons.filter(({ is_archived }) => !is_archived);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!reasonId) {
      setError(t("deals.lose.pick"));
      return;
    }
    setIsSaving(true);
    try {
      await dealService.lose(workspaceSlug, deal.id, { reason_id: reasonId, note: note.trim() });
      setToast({ type: "success", title: t("deals.lose.done", { deal: deal.name }) });
      loseDialog.close();
    } catch (saveError) {
      const { field, error: message } = saveError as TAnswerError;
      if (field === "reason_id" && message) setError(message);
      else showTimeError(t("deals.not_saved"), saveError, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
    void reload();
  };

  const renderReasons = () => {
    if (!reasons) return loadError ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    return (
      <RadioGroupField
        size="lg"
        density="comfortable"
        name="reason"
        label={t("deals.lose.reason")}
        error={error}
        value={reasonId}
        onValueChange={(id) => {
          setReasonId(id);
          setError(undefined);
        }}
      >
        {reasons.map((reason) => (
          <RadioGroupFieldOption key={reason.id} value={reason.id} label={names.reason(reason)} />
        ))}
      </RadioGroupField>
    );
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("deals.lose.title")}</DialogTitle>
            <DialogDescription>{deal.name}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {waiting && (
              <p className="rounded-md bg-layer-1 px-3 py-2.5 text-body-sm-regular text-primary">
                {t("proposals.win.lose", { number: waiting.number })}
              </p>
            )}
            {renderReasons()}
            <TextAreaField
              size="lg"
              autoResize
              maxRows={6}
              name="note"
              label={t("deals.lose.note")}
              hint={t("deals.lose.note_hint")}
              maxLength={MAX_NOTE}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={loseDialog.close}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("deals.lose.submit")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** Asks why a deal ended, so there's something to learn from the ones that didn't work out. */
export function LoseDialog(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { value, isOpen, run } = loseDialog.useOpened();

  if (!value) return null;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) loseDialog.close();
      }}
    >
      <DialogContent size="sm">
        <LoseForm key={run} workspaceSlug={workspaceSlug} deal={value} />
      </DialogContent>
    </Dialog>
  );
}
