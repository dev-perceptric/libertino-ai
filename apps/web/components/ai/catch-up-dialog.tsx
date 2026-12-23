/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";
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
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TAISummary, TAISummaryPeriod, TAISummarySection } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
import { dayOf } from "@/components/time-tracking/helper";
// local imports
import { AIErrorNote } from "./ai-error";
import { SourceLink } from "./source-link";
import type { TQuestion } from "./use-question";
import { AIWaiting } from "./waiting";

const SECTIONS: readonly TAISummarySection[] = ["happened", "decided", "open", "waiting", "deadline"];

const DAYS = ["7", "30", "90"] as const satisfies readonly TAISummaryPeriod[];

/** When nobody knows their last visit, the server looks back this far. */
const UNKNOWN_VISIT: TAISummaryPeriod = "30";

const LONGEST: TAISummaryPeriod = "90";

function Summary(props: { summary: TAISummary; period: TAISummaryPeriod }) {
  const { summary, period } = props;
  // refs
  const resultRef = useRef<HTMLParagraphElement>(null);
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const since = formatDate(dayOf(summary.since));
  const isUnknown = period === "last_visit" && summary.since_is === UNKNOWN_VISIT;
  const isEmpty = SECTIONS.every((section) => !summary.sections[section].length);

  useEffect(() => resultRef.current?.focus(), []);

  if (isEmpty)
    return (
      <div className="flex flex-col gap-1 py-4">
        <p ref={resultRef} tabIndex={-1} className="text-body-sm-medium text-primary outline-none">
          {t("ai_assistant.catch_up.nothing", { date: since })}
        </p>
        {period !== LONGEST && (
          <p className="text-body-xs-regular text-tertiary">{t("ai_assistant.catch_up.nothing_description")}</p>
        )}
      </div>
    );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 text-body-xs-regular text-tertiary">
        <p ref={resultRef} tabIndex={-1} className="outline-none">
          {isUnknown ? t("ai_assistant.catch_up.first_time") : t("ai_assistant.catch_up.since", { date: since })}
        </p>
        {summary.is_partial && <p>{t("ai_assistant.catch_up.partial")}</p>}
      </div>
      {SECTIONS.map((section) => {
        const lines = summary.sections[section];
        return (
          <section key={section} className="flex flex-col gap-1.5">
            <h3 className="text-body-sm-semibold text-primary">{t(`ai_assistant.catch_up.sections.${section}`)}</h3>
            {lines.length ? (
              <ul className="flex flex-col gap-1.5">
                {lines.map(({ text, sources }) => (
                  <li key={`${text}${sources.join()}`} className="text-body-sm-regular break-words text-primary">
                    {text}{" "}
                    {sources.map((id) => {
                      const source = summary.sources[id];
                      return source && <SourceLink key={id} {...source} />;
                    })}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm-regular text-tertiary">{t(`ai_assistant.catch_up.none.${section}`)}</p>
            )}
          </section>
        );
      })}
      <p className="border-t border-subtle pt-3 text-caption-md-regular text-tertiary">
        {t("ai_assistant.catch_up.only_you")}
      </p>
    </div>
  );
}

type Props = {
  name: string;
  isOpen: boolean;
  period: TAISummaryPeriod;
  question: TQuestion<TAISummary>;
  onAsk: (period: TAISummaryPeriod) => void;
  onClose: () => void;
};

/** What happened since someone last looked, with a link to where each sentence comes from. */
export function CatchUpDialog(props: Props) {
  const { name, isOpen, period, question, onAsk, onClose } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="sm">
        <DialogMain>
          <DialogHeader>
            <DialogHeading>
              <DialogTitle>{t("ai_assistant.catch_up.title", { name })}</DialogTitle>
            </DialogHeading>
          </DialogHeader>
          <DialogBody tabIndex={0}>
            <div className="flex flex-col gap-5">
              <SelectField<TAISummaryPeriod>
                size="lg"
                label={t("ai_assistant.catch_up.period")}
                options={[
                  { value: "last_visit", label: t("ai_assistant.catch_up.last_visit") },
                  ...DAYS.map((value) => ({ value, label: t("ai_assistant.catch_up.days", { count: Number(value) }) })),
                ]}
                value={period}
                disabled={question.status === "asking"}
                onValueChange={(value) => {
                  if (value && value !== period) onAsk(value);
                }}
              />
              {question.status === "asking" && <AIWaiting />}
              {question.status === "failed" && <AIErrorNote error={question.error} onRetry={() => onAsk(period)} />}
              {question.status === "answered" && <Summary summary={question.answer} period={period} />}
            </div>
          </DialogBody>
        </DialogMain>
        <DialogActions>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("ai_assistant.common.close")}
            onClick={onClose}
          />
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
