/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TProposalReply } from "@plane/types";
// local imports
import type { TWordErrors, TWords } from "./helper";

type Props = {
  answer: TProposalReply;
  words: TWords;
  errors: TWordErrors;
  hasTerms: boolean;
  /** Someone who isn't signed in proves who they are with their address. */
  asksEmail: boolean;
  onChange: (change: Partial<TWords>) => void;
};

/** Who answers, and what they have to say or sign. */
export function AnswerFields({ answer, words, errors, hasTerms, asksEmail, onChange }: Props) {
  // hooks
  const { t } = useTranslation();
  // derived values
  const isAccepting = answer === "accepted";

  const who: ReactNode = (
    <>
      <InputField
        size="lg"
        orientation="vertical"
        name="name"
        autoComplete="name"
        maxLength={255}
        label={t("proposals.answer.name")}
        value={words.name}
        error={errors.name}
        onChange={(e) => onChange({ name: e.target.value })}
      />
      {asksEmail && (
        <InputField
          size="lg"
          orientation="vertical"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={255}
          label={t("proposals.answer.email")}
          hint={t("proposals.answer.email_hint")}
          value={words.email}
          error={errors.email}
          onChange={(e) => onChange({ email: e.target.value })}
        />
      )}
    </>
  );

  if (!isAccepting)
    return (
      <>
        <TextAreaField
          size="lg"
          name="note"
          autoResize
          rows={4}
          maxRows={10}
          maxLength={5000}
          label={t(answer === "changes" ? "proposals.answer.changes_note" : "proposals.answer.decline_note")}
          hint={answer === "declined" ? t("proposals.answer.decline_hint") : undefined}
          value={words.note}
          error={errors.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
        {who}
      </>
    );

  return (
    <>
      {who}
      <CheckboxField
        size="lg"
        name="agreed"
        label={t(hasTerms ? "proposals.answer.agree_terms" : "proposals.answer.agree")}
        checked={words.agreed}
        error={errors.agreed}
        aria-invalid={Boolean(errors.agreed)}
        onCheckedChange={(agreed) => onChange({ agreed })}
      />
      <InputField
        size="lg"
        orientation="vertical"
        name="signature"
        autoComplete="off"
        maxLength={255}
        label={t("proposals.answer.signature")}
        value={words.signature}
        error={errors.signature}
        onChange={(e) => onChange({ signature: e.target.value })}
      />
    </>
  );
}
