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
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealPayload } from "@plane/types";
// components
import { CurrencySelect } from "@/components/global/currency-select";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useClients } from "@/hooks/use-clients";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";

const dealService = new DealService();

const MAX_NAME = 120;

type Props = {
  workspaceSlug: string;
  deal: TDealDetail;
  isOpen: boolean;
  onSaved: (deal: TDealDetail) => void;
  onClose: () => void;
};

const EditForm = observer(function EditForm(props: Omit<Props, "isOpen">) {
  const { workspaceSlug, deal, onSaved, onClose } = props;
  // states
  const [name, setName] = useState(deal.name);
  const [clientId, setClientId] = useState(deal.client.id);
  const [currency, setCurrency] = useState(deal.currency);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const others = (clients ?? []).filter(({ id, archived_at }) => id !== deal.client.id && !archived_at);
  const isOpen = deal.state === "open";

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!name.trim()) {
      setErrors({ name: t("deals.new_deal.name_required") });
      return;
    }
    const data: Partial<TDealPayload> = {
      ...(name.trim() === deal.name ? {} : { name: name.trim() }),
      ...(clientId === deal.client.id ? {} : { client_id: clientId }),
      ...(currency === deal.currency ? {} : { currency }),
    };
    setIsSaving(true);
    try {
      const saved = await dealService.update(workspaceSlug, deal.id, data);
      // Another client can pay in another currency
      if (saved.currency !== currency)
        setToast({
          type: "info",
          title: t("deals.edit.currency_follows", { currency: saved.currency, client: saved.client.name }),
        });
      onSaved(saved);
      onClose();
    } catch (error) {
      const { field, error: message } = error as TAnswerError;
      if (field && message) setErrors({ [field]: message });
      else showTimeError(t("deals.not_saved"), error, t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("deals.edit.title")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              label={t("deals.new_deal.name")}
              maxLength={MAX_NAME}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors({});
              }}
            />
            {isOpen && (
              <>
                <SelectField
                  size="lg"
                  label={t("deals.fields.client")}
                  hint={deal.client_is_fixed ? t("deals.edit.client_fixed") : undefined}
                  disabled={deal.client_is_fixed}
                  options={[deal.client, ...others].map((client) => ({ value: client.id, label: client.name }))}
                  value={clientId}
                  error={errors.client_id}
                  onValueChange={(id) => {
                    if (id) setClientId(id);
                    setErrors({});
                  }}
                />
                <CurrencySelect
                  label={t("budgets.list.currency")}
                  hint={errors.currency}
                  value={currency}
                  onChange={(code) => {
                    setCurrency(code);
                    setErrors({});
                  }}
                />
              </>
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
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.save")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** The name of a deal, whose it is and what they pay in. The rest is changed on its page. */
export function EditDealDialog(props: Props) {
  const { isOpen, onClose, ...form } = props;
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <EditForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
