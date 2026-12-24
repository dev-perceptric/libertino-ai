/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TProposalPage, TProposalReply } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay } from "@/components/budgets/helper";
import { dayOf } from "@/components/time-tracking/helper";
// services
import type { TProposalSource } from "@/services/client-portal/portal-proposal.service";
// local imports
import { AnswerDialog, useAcceptLabel, useAnswerProblem } from "./answer-dialog";
import { NO_WORDS, isSameName, portalProposalService } from "./helper";
import type { TWords } from "./helper";

type Props = {
  page: TProposalPage;
  source: TProposalSource;
  onAnswered: (page: TProposalPage) => void;
  onReload: () => Promise<TProposalPage | undefined>;
};

type TBoxProps = { title: string; text?: string; children?: ReactNode };

function Box({ title, text, children }: TBoxProps) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-subtle bg-surface-1 p-4">
      <p className="text-body-md-semibold break-words text-primary">{title}</p>
      {text && <p className="text-body-sm-regular break-words text-secondary">{text}</p>}
      {children}
    </div>
  );
}

/** What was said, and what happens next. */
function Answered({ page, isMine }: { page: TProposalPage; isMine: boolean }) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const { answer } = page;
  if (!answer) return null;
  // derived values
  const agency = page.style.name;
  const facts = { name: answer.name, date: formatDay(dayOf(answer.answered_at)) };
  const words: Record<TProposalReply, TBoxProps> = {
    accepted: isMine
      ? { title: t("proposals.answer.you_accepted"), text: t("proposals.answer.accepted_text", { agency }) }
      : {
          title: t("proposals.answer.someone_accepted", facts),
          text: t("proposals.answer.accepted_text_other", { agency }),
        },
    changes: {
      title: isMine ? t("proposals.answer.you_asked", { agency }) : t("proposals.answer.someone_asked", facts),
    },
    declined: {
      title: isMine ? t("proposals.answer.you_declined", { agency }) : t("proposals.answer.someone_declined", facts),
    },
  };

  return (
    <Box {...words[answer.answer]}>
      {answer.note && (
        <div className="flex flex-col gap-0.5 text-body-sm-regular">
          <span className="text-tertiary">{t("proposals.answer.note")}</span>
          <span className="break-words whitespace-pre-wrap text-primary">{answer.note}</span>
        </div>
      )}
    </Box>
  );
}

type TEndedProps = Pick<Props, "page" | "source"> & {
  /** The button is gone after this */
  onAsked: () => void;
};

/** After the last day there's nothing to answer, and they can ask for a new one. */
function Ended({ page, source, onAsked }: TEndedProps) {
  // states
  const [state, setState] = useState<"idle" | "busy" | "asked">("idle");
  const [error, setError] = useState("");
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const getProblem = useAnswerProblem(page);

  const handleAsk = async (): Promise<void> => {
    setState("busy");
    setError("");
    try {
      await portalProposalService.askAgain(source);
      setState("asked");
      onAsked();
    } catch (problem) {
      setError(getProblem(problem));
      setState("idle");
    }
  };

  return (
    <Box title={t("proposals.answer.ended", { date: page.valid_until ? formatDay(page.valid_until) : "" })}>
      {state !== "asked" && (
        <Button
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("proposals.answer.ask_again")}
          loading={state === "busy"}
          disabled={page.you?.why_not === "preview"}
          onClick={() => void handleAsk()}
        />
      )}
      <p role="status" className="text-body-sm-regular text-secondary empty:hidden">
        {state === "asked" && t("proposals.answer.asked_again", { agency: page.style.name })}
      </p>
      {error && (
        <p role="alert" className="text-body-sm-regular text-danger-primary">
          {error}
        </p>
      )}
    </Box>
  );
}

/** At the bottom of a proposal: the three answers, or what was answered. */
export function AnswerPanel({ page, source, onAnswered, onReload }: Props) {
  const { you, answer, state } = page;
  // states
  const [words, setWords] = useState<TWords>({ ...NO_WORDS, name: you?.name ?? "" });
  const [asked, setAsked] = useState<{ answer: TProposalReply; page: TProposalPage } | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const [isSomeoneElse, setIsSomeoneElse] = useState(false);
  const [hasAnswered, setHasAnswered] = useState(false);
  const [refusal, setRefusal] = useState("");
  // refs
  const resultRef = useRef<HTMLDivElement>(null);
  // hooks
  const { t } = useTranslation();
  const getAcceptLabel = useAcceptLabel();
  // derived values
  const isByLink = source.token !== undefined;
  const isPreview = you?.why_not === "preview";
  const asksEmail = isByLink && (isSomeoneElse || !you?.can_answer);
  const canAnswer = state === "sent" && !answer;
  const hasEnded = state === "expired" && !answer;
  const isMine = hasAnswered || Boolean(you?.can_answer && you.name && you.name === answer?.name);
  const facts = { agency: page.style.name, client: page.client_name };

  /** The buttons are gone, so the focus goes to what came in their place. */
  const showResult = (): void => {
    setIsOpen(false);
    setTimeout(() => resultRef.current?.focus());
  };

  const start = (reply: TProposalReply): void => {
    setRefusal("");
    setAsked({ answer: reply, page });
    setIsOpen(true);
  };

  const notice = refusal && (
    <p role="alert" className="text-body-sm-medium break-words text-primary">
      {refusal}
    </p>
  );

  const renderAnswers = () => {
    if (you && !you.can_answer && !isPreview && !isSomeoneElse)
      return (
        <Box title={t(`proposals.answer.${you.why_not || "not_sent_to_you"}`, facts)}>
          {isByLink && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("proposals.answer.other_address")}
              onClick={() => {
                setIsSomeoneElse(true);
                setWords(NO_WORDS);
              }}
            />
          )}
        </Box>
      );
    return (
      <section
        aria-label={t("proposals.answer.label")}
        className="flex flex-col gap-3 rounded-lg border border-subtle bg-surface-1 p-3 shadow-raised-200 sm:p-4"
      >
        {notice}
        {isPreview && <p className="text-body-sm-regular text-secondary">{t("proposals.answer.preview", facts)}</p>}
        <div className="flex flex-wrap gap-2 [&>*]:w-auto! max-sm:[&>*]:grow max-sm:[&>*:first-child]:basis-full">
          <Button
            variant="primary"
            size="lg"
            stretch="full"
            label={getAcceptLabel(page)}
            disabled={isPreview}
            onClick={() => start("accepted")}
          />
          <Button
            variant="secondary"
            size="lg"
            stretch="full"
            label={t("proposals.answer.changes")}
            disabled={isPreview}
            onClick={() => start("changes")}
          />
          <Button
            variant="secondary"
            size="lg"
            stretch="full"
            label={t("proposals.answer.decline")}
            disabled={isPreview}
            onClick={() => start("declined")}
          />
        </div>
      </section>
    );
  };

  const renderContent = () => {
    if (answer) return <Answered page={page} isMine={isMine} />;
    if (canAnswer) return renderAnswers();
    if (hasEnded) return <Ended page={page} source={source} onAsked={showResult} />;
    return <Box title={t("proposals.answer.closed")} />;
  };

  return (
    // Always in view while there's something to do. The pages around it have this much room below, so it goes over it
    <div className={cn("flex flex-col gap-3", (canAnswer || hasEnded) && "sticky -bottom-6 z-10")}>
      {!canAnswer && notice}
      <div ref={resultRef} tabIndex={-1} className="outline-none">
        {renderContent()}
      </div>
      {asked && (
        <AnswerDialog
          {...asked}
          isOpen={isOpen}
          source={source}
          asksEmail={asksEmail}
          words={words}
          onWords={(change) => setWords((before) => ({ ...before, ...change }))}
          onAnswered={(answered) => {
            // After a lost connection it can be the answer of someone else
            setHasAnswered(isSameName(answered.answer?.name ?? "", words.name));
            onAnswered(answered);
            showResult();
          }}
          onReload={onReload}
          onRefused={(message) => {
            setRefusal(message);
            showResult();
          }}
          onClose={() => setIsOpen(false)}
        />
      )}
    </div>
  );
}
