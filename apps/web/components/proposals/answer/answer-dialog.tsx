/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TProposalPage, TProposalProblem, TProposalProblemCode, TProposalReply } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { looksLikeEmail } from "@/components/client-portal/team/helper";
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// services
import type { TProposalSource } from "@/services/client-portal/portal-proposal.service";
// local imports
import { AnswerFields } from "./answer-fields";
import { CodeStep } from "./code-step";
import { isSameName, portalProposalService } from "./helper";
import type { TWordErrors, TWords } from "./helper";

const TOO_MANY = 429;
const CONFLICT = 409;

const TITLES: Readonly<Record<TProposalReply, string>> = {
  accepted: "proposals.answer.accept_title",
  changes: "proposals.answer.changes",
  declined: "proposals.answer.decline_title",
};

const SUBMITS: Readonly<Record<TProposalReply, string>> = {
  accepted: "proposals.answer.accept",
  changes: "proposals.answer.changes_send",
  declined: "proposals.answer.decline",
};

// The server says it in English, and the reader may not
const SAID: Partial<Record<TProposalProblemCode, string>> = {
  not_sent_to_you: "proposals.answer.not_sent_to_you",
  cannot_approve: "proposals.answer.cannot_approve",
  newer: "proposals.answer.newer",
  answered: "proposals.answer.answered",
  ended: "proposals.answer.ended",
  closed: "proposals.answer.closed",
  too_many: "proposals.answer.too_many",
};

/** What went wrong, in the language of the page. */
export const useAnswerProblem = (page: TProposalPage): ((problem: unknown) => string) => {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  return (problem) => {
    const { code, error } = (problem ?? {}) as TProposalProblem;
    const key = code && SAID[code];
    if (!key) return error ?? t("proposals.answer.failed");
    return t(key, {
      agency: page.style.name,
      client: page.client_name,
      date: page.valid_until ? formatDay(page.valid_until) : "",
    });
  };
};

/** "Accept for $12,100.00", so nobody agrees to an amount they didn't see. */
export const useAcceptLabel = (): ((page: TProposalPage) => string) => {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  return ({ parts }) => {
    const price = parts.flatMap((part) => (part.id === "price" ? [part.price] : []))[0];
    if (!price?.total) return t("proposals.answer.accept");
    const amount = formatMoney(price.total, price.currency);
    return t(price.per ? "proposals.answer.accept_for_month" : "proposals.answer.accept_for", { amount });
  };
};

type Props = {
  answer: TProposalReply;
  /** As it was on screen when they pressed the button. That's what they answer to. */
  page: TProposalPage;
  source: TProposalSource;
  asksEmail: boolean;
  words: TWords;
  onWords: (change: Partial<TWords>) => void;
  onAnswered: (page: TProposalPage) => void;
  /** Gets the page again, and says what's true now. */
  onReload: () => Promise<TProposalPage | undefined>;
  /** It can't be answered anymore, or not this version. */
  onRefused: (message: string) => void;
  onClose: () => void;
};

function AnswerForm(props: Props) {
  const { answer, page, source, asksEmail, words, onWords, onAnswered, onReload, onRefused, onClose } = props;
  // states
  const [errors, setErrors] = useState<TWordErrors>({});
  const [step, setStep] = useState<"words" | "code">("words");
  const [code, setCode] = useState("");
  const [isSentAgain, setIsSentAgain] = useState(false);
  const [busy, setBusy] = useState<"answer" | "code" | undefined>();
  // hooks
  const { t } = useTranslation();
  const getProblem = useAnswerProblem(page);
  const getAcceptLabel = useAcceptLabel();
  // derived values
  const agency = page.style.name;
  const email = words.email.trim();

  const findErrors = (): TWordErrors => {
    const isAccepting = answer === "accepted";
    return {
      ...(!words.name.trim() && { name: t("proposals.answer.name_missing") }),
      ...(asksEmail && !looksLikeEmail(email) && { email: t("proposals.answer.email_missing") }),
      ...(isAccepting && !words.agreed && { agreed: t("proposals.answer.agree_missing") }),
      ...(isAccepting &&
        !isSameName(words.signature, words.name) && { signature: t("proposals.answer.signature_wrong") }),
      ...(answer === "changes" && !words.note.trim() && { note: t("proposals.answer.note_missing", { agency }) }),
    };
  };

  /** A refusal that belongs to a field goes there. */
  const showProblem = async (problem: unknown): Promise<void> => {
    const { status, code: kind, field } = (problem ?? {}) as TProposalProblem;
    if (!status) {
      // Their answer can have arrived all the same, so first see what the page says
      const now = await onReload();
      if (now?.answer) return onAnswered(now);
    }
    if (status === CONFLICT) {
      await onReload();
      return onRefused(getProblem(problem));
    }
    if (field === "code") {
      setErrors({ code: t(`proposals.answer.${status === TOO_MANY ? "code_too_many" : "code_wrong"}`) });
      return;
    }
    const isAboutAddress = asksEmail && (kind === "not_sent_to_you" || kind === "cannot_approve" || field === "email");
    if (isAboutAddress) setStep("words");
    setErrors({ [isAboutAddress ? "email" : "form"]: getProblem(problem) });
  };

  const sendCode = async (isAgain: boolean): Promise<void> => {
    setBusy("code");
    setErrors({});
    setIsSentAgain(false);
    try {
      await portalProposalService.sendCode(source, email);
      setCode("");
      setStep("code");
      setIsSentAgain(isAgain);
    } catch (problem) {
      await showProblem(problem);
    }
    setBusy(undefined);
  };

  const handleSubmit = async (): Promise<void> => {
    if (busy) return;
    const isWithCode = step === "code";
    const found = isWithCode && !code.trim() ? { code: t("proposals.answer.code_missing") } : findErrors();
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy("answer");
    try {
      const answered = await portalProposalService.answer(source, {
        version: page.version,
        answer,
        name: words.name.trim(),
        note: answer === "accepted" ? "" : words.note.trim(),
        ...(answer === "accepted" && { signature: words.signature.trim(), agreed: words.agreed }),
        ...(asksEmail && { email }),
        ...(isWithCode && { code: code.trim() }),
      });
      onAnswered(answered);
      return;
    } catch (problem) {
      const { code: kind } = (problem ?? {}) as TProposalProblem;
      if (kind === "code_needed") return sendCode(false);
      await showProblem(problem);
    }
    setBusy(undefined);
  };

  if (step === "code")
    return (
      <DialogForm
        title={t("proposals.answer.code_title")}
        description={t("proposals.answer.code_text", { email })}
        submitLabel={t("proposals.answer.code_confirm")}
        isSaving={busy === "answer"}
        error={errors.form}
        onSubmit={() => void handleSubmit()}
        onCancel={onClose}
      >
        <CodeStep
          code={code}
          error={errors.code}
          isSentAgain={isSentAgain}
          isSending={busy === "code"}
          onChange={(value) => {
            setCode(value);
            setErrors({});
          }}
          onSendAgain={() => void sendCode(true)}
          onOtherAddress={() => {
            setStep("words");
            setErrors({});
          }}
        />
      </DialogForm>
    );

  return (
    <DialogForm
      title={t(TITLES[answer])}
      submitLabel={answer === "accepted" ? getAcceptLabel(page) : t(SUBMITS[answer])}
      isSaving={Boolean(busy)}
      error={errors.form}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <AnswerFields
        answer={answer}
        words={words}
        errors={errors}
        hasTerms={page.has_terms}
        asksEmail={asksEmail}
        onChange={(change) => {
          onWords(change);
          setErrors({});
        }}
      />
    </DialogForm>
  );
}

/** Accepting, asking for changes or declining, with a code from an email when we don't know who it is. */
export function AnswerDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...form } = props;
  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <AnswerForm {...form} />
    </FormDialog>
  );
}
