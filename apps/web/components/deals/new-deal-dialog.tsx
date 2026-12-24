/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { observer } from "mobx-react";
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
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useClients } from "@/hooks/use-clients";
import { useReloadDeals } from "@/hooks/use-deals";
import { useReader, useTeam } from "@/hooks/use-team";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";
// local imports
import { ClientField, readClient } from "./client-field";
import type { TPickedClient } from "./client-field";
import { newDealDialog } from "./opener";

const dealService = new DealService();

const MAX_NAME = 120;

type TField = "client" | "name" | "owner";
/** What the server calls the fields */
const FIELDS: Record<string, TField> = {
  client_id: "client",
  client_name: "client",
  name: "name",
  owner_id: "owner",
};

type Props = {
  workspaceSlug: string;
  client?: { id: string; name: string };
  stageId?: string;
  nameRef: RefObject<HTMLInputElement | null>;
};

const NewDealForm = observer(function NewDealForm(props: Props) {
  const { workspaceSlug, client, stageId, nameRef } = props;
  // store hooks
  const reader = useReader(workspaceSlug);
  const team = useTeam();
  // states
  const [picked, setPicked] = useState<TPickedClient>(client ? { typed: client.name, id: client.id } : { typed: "" });
  const [name, setName] = useState("");
  const [ownerId, setOwnerId] = useState(reader.id);
  const [errors, setErrors] = useState<Partial<Record<TField, string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const router = useAppRouter();
  const { data: clients } = useClients(workspaceSlug);
  const reload = useReloadDeals();
  const { t } = useTranslation();
  // derived values
  const choices = (clients ?? []).filter(({ archived_at }) => !archived_at);

  useEffect(() => {
    if (errors.name) nameRef.current?.focus();
  }, [errors.name, nameRef]);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (isSaving) return;
    const known = readClient(picked, choices);
    setPicked(known);
    if (!known.id && !known.isNew) {
      setErrors({ client: t(known.typed.trim() ? "deals.new_deal.client_unclear" : "deals.new_deal.client_required") });
      return;
    }
    if (!name.trim()) {
      setErrors({ name: t("deals.new_deal.name_required") });
      return;
    }
    setErrors({});
    setIsSaving(true);
    try {
      const deal = await dealService.create(workspaceSlug, {
        name: name.trim(),
        ...(known.id ? { client_id: known.id } : { client_name: known.typed }),
        ...(reader.isAdmin && ownerId ? { owner_id: ownerId } : {}),
        ...(stageId ? { stage_id: stageId } : {}),
      });
      void reload();
      newDealDialog.close();
      router.push(`/${workspaceSlug}/deals/${deal.id}/`);
    } catch (error) {
      const { field, error: message } = error as TAnswerError;
      const place = FIELDS[field ?? ""];
      if (place && message) setErrors({ [place]: message });
      else showTimeError(t("deals.not_saved"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("deals.new")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5">
            <ClientField
              clients={choices}
              value={picked}
              onChange={(value) => {
                setPicked(value);
                setErrors({});
              }}
              error={errors.client}
            />
            <InputField
              ref={nameRef}
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("deals.new_deal.name")}
              placeholder={t("deals.new_deal.name_placeholder")}
              maxLength={MAX_NAME}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors({});
              }}
            />
            {reader.isAdmin && (
              <SelectField
                size="lg"
                label={t("deals.new_deal.owner")}
                options={team.map((member) => ({ value: member.id, label: member.name }))}
                value={ownerId}
                error={errors.owner}
                onValueChange={(id) => {
                  if (id) setOwnerId(id);
                  setErrors({});
                }}
              />
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={newDealDialog.close}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("deals.new_deal.submit")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** Three questions on one screen, because someone's still on the phone while they fill it in. */
export function NewDealDialog(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // refs
  const nameRef = useRef<HTMLInputElement>(null);
  // hooks
  const { value, isOpen, run } = newDealDialog.useOpened();

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) newDealDialog.close();
      }}
      // Only then the dialog knows where the focus goes back to. It starts in the first field by itself
      onOpenChangeComplete={(open) => {
        if (open && value?.client) nameRef.current?.focus();
      }}
    >
      <DialogContent size="sm">
        <NewDealForm
          key={run}
          workspaceSlug={workspaceSlug}
          client={value?.client}
          stageId={value?.stageId}
          nameRef={nameRef}
        />
      </DialogContent>
    </Dialog>
  );
}
