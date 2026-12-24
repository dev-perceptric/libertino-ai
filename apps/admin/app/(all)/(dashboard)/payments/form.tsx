/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@makeplane/propel/components/button";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { API_BASE_URL } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TInstanceConfigurationKeys } from "@plane/types";
// components
import { ControllerInput } from "@/components/common/controller-input";
import { CopyField } from "@/components/common/copy-field";
// hooks
import { useInstance } from "@/hooks/store";

/** What Stripe tells us about, by the names it has in Stripe. */
const MESSAGES = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
];
const ACCOUNT_MESSAGES = ["account.updated", "account.application.deauthorized"];

type TKeys = "connect" | "own";

type TFormValues = { STRIPE_KEYS: TKeys; STRIPE_SECRET_KEY: string; STRIPE_MESSAGE_SECRET: string };

type Props = {
  keys: TKeys;
  /** The secrets that have a value. Nobody can read the value itself back. */
  filledIn: TInstanceConfigurationKeys[];
};

/** The Stripe keys of this server. */
export function InstancePaymentsForm({ keys, filledIn }: Props) {
  // states
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  // hooks
  const { t } = useTranslation();
  // store
  const { updateInstanceConfigurations } = useInstance();
  // form data
  const {
    handleSubmit,
    control,
    watch,
    reset,
    formState: { isSubmitting },
  } = useForm<TFormValues>({
    defaultValues: { STRIPE_KEYS: keys, STRIPE_SECRET_KEY: "", STRIPE_MESSAGE_SECRET: "" },
  });
  const messages = watch("STRIPE_KEYS") === "own" ? MESSAGES : [...MESSAGES, ...ACCOUNT_MESSAGES];
  const hasKey = filledIn.includes("STRIPE_SECRET_KEY");

  const tellFailed = () =>
    setToast({ type: "error", title: t("payments.account.failed"), message: t("client_portal.common.try_again") });

  const onSubmit = async (values: TFormValues) => {
    try {
      await updateInstanceConfigurations(values);
      reset({ ...values, STRIPE_SECRET_KEY: "", STRIPE_MESSAGE_SECRET: "" });
      setToast({
        type: "success",
        title: t("payments.server.saved"),
        message: t("payments.server.saved_description"),
      });
    } catch {
      tellFailed();
    }
  };

  const handleRemove = async () => {
    setIsRemoving(true);
    try {
      // Empty text means "not changed" for a secret
      await updateInstanceConfigurations({ STRIPE_SECRET_KEY: null, STRIPE_MESSAGE_SECRET: null });
      setIsRemoveOpen(false);
    } catch {
      tellFailed();
    }
    setIsRemoving(false);
  };

  return (
    <div className="flex w-full max-w-2xl flex-col items-start gap-8">
      <Controller
        control={control}
        name="STRIPE_KEYS"
        render={({ field: { value, onChange } }) => (
          <RadioGroupField<TKeys>
            name="STRIPE_KEYS"
            size="lg"
            density="comfortable"
            label={t("payments.server.who")}
            value={value}
            onValueChange={onChange}
          >
            <RadioGroupFieldOption
              value="own"
              label={t("payments.server.own")}
              description={t("payments.server.own_hint")}
            />
            <RadioGroupFieldOption
              value="connect"
              label={t("payments.server.connect")}
              description={t("payments.server.connect_hint")}
            />
          </RadioGroupField>
        )}
      />
      <div className="flex w-full flex-col gap-6">
        <ControllerInput
          control={control}
          type="password"
          name="STRIPE_SECRET_KEY"
          label={t("payments.server.secret_key")}
          description={t("payments.server.secret_key_hint")}
          placeholder={hasKey ? t("payments.server.filled_in") : "rk_live_"}
          error={false}
          required={false}
        />
        <CopyField
          label={t("payments.server.address")}
          url={`${API_BASE_URL || window.location.origin}/api/stripe/messages/`}
          description={
            <>
              {t("payments.server.messages")}
              <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-5">
                {messages.map((message) => (
                  <li key={message}>
                    <code className="break-all">{message}</code>
                  </li>
                ))}
              </ul>
            </>
          }
        />
        <ControllerInput
          control={control}
          type="password"
          name="STRIPE_MESSAGE_SECRET"
          label={t("payments.server.message_secret")}
          description={t("payments.server.message_secret_hint")}
          placeholder={filledIn.includes("STRIPE_MESSAGE_SECRET") ? t("payments.server.filled_in") : "whsec_"}
          error={false}
          required={false}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          onClick={(e) => void handleSubmit(onSubmit)(e)}
          loading={isSubmitting}
          label={t("client_portal.common.save")}
        />
        {hasKey && (
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            onClick={() => setIsRemoveOpen(true)}
            label={t("payments.server.remove")}
          />
        )}
      </div>
      <ConfirmDialog
        isOpen={isRemoveOpen}
        title={t("payments.server.remove_title")}
        content={t("payments.server.remove_description")}
        primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("payments.server.remove") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isRemoving}
        handleClose={() => setIsRemoveOpen(false)}
        handleSubmit={handleRemove}
      />
    </div>
  );
}
