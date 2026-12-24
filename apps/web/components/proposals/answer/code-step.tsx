/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";

type Props = {
  code: string;
  error: string | undefined;
  /** Another code went out, so the one before it doesn't work anymore. */
  isSentAgain: boolean;
  isSending: boolean;
  onChange: (code: string) => void;
  onSendAgain: () => void;
  onOtherAddress: () => void;
};

/** The code from the email, which says that the address is really theirs. */
export function CodeStep({ code, error, isSentAgain, isSending, onChange, onSendAgain, onOtherAddress }: Props) {
  // refs
  const fieldRef = useRef<HTMLInputElement>(null);
  // hooks
  const { t } = useTranslation();

  // It takes the place of the form, so the focus would be left on nothing
  useEffect(() => fieldRef.current?.focus(), []);

  return (
    <>
      <InputField
        ref={fieldRef}
        size="lg"
        orientation="vertical"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={20}
        label={t("proposals.answer.code")}
        value={code}
        error={error}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("proposals.answer.code_again")}
          loading={isSending}
          onClick={onSendAgain}
        />
        <Button
          variant="ghost"
          size="md"
          stretch="auto"
          label={t("proposals.answer.other_address")}
          onClick={onOtherAddress}
        />
      </div>
      <p role="status" className="text-body-xs-regular text-secondary empty:hidden">
        {isSentAgain && t("proposals.answer.code_sent_again")}
      </p>
    </>
  );
}
